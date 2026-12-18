// Appoint the first administrators of an organization, and the break-glass for a locked-out organization. Run on a machine with OWNER access to the
// database (never from the web server). Nothing here can sign anyone in: it only creates an account that has no password yet, and prints a one-time
// setup code. The person opens /staff/setup, chooses their own password and scans their own authenticator.
//   DATABASE_URL=postgresql://owner@host/db PEPPER=... node server/staff-admin.mjs create-org  --name "BS IT Society" --slug bsit
//   ...                                                   node server/staff-admin.mjs create-election --org bsit                               (an empty DRAFT election; prints its id for VITE_ELECTION_ID)
//   ...                                                   node server/staff-admin.mjs invite      --org bsit --username maria --name "Maria Santos" --role ADMIN [--days 2]
//   ...                                                   node server/staff-admin.mjs reinvite    --username maria [--days 2]      (lost phone and recovery codes, nobody left to approve)
//   ...                                                   node server/staff-admin.mjs disable     --username maria                  (break-glass; recorded in the audit log)
//   ...                                                   node server/staff-admin.mjs purge-members --org bsit --through 2026 [--apply yes]   (erase students whose graduation year has passed; without --apply it only counts)
//   ...                                                   node server/staff-admin.mjs erase-student --org bsit --student 2026-00001            (erase one person on request)
import pg from 'pg'; import { generateSetupCode } from './accounts.mjs';
const [cmd, ...rest] = process.argv.slice(2), a = {}; for (let i = 0; i < rest.length; i += 2) a[rest[i].replace(/^--/, '')] = rest[i + 1];
const die = (m) => { console.error(m); process.exit(1); };
if (!process.env.DATABASE_URL || !process.env.PEPPER) die('DATABASE_URL (owner) and PEPPER are required');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
const days = Math.min(Math.max(parseInt(a.days ?? '2', 10) || 2, 1), 14);
const show = (c, username) => console.log(`\nSetup code for ${username}: ${c.code}\nValid for ${days} day(s), works once. Give it to ${username} in person, then they open /staff/setup.\n`);
try {
  if (cmd === 'create-org') { if (!a.name || !/^[a-z0-9-]{2,40}$/.test(a.slug ?? '')) die('usage: create-org --name <name> --slug <lowercase-slug>');
    await db.query('INSERT INTO org.organizations(slug, name) VALUES ($1, $2)', [a.slug, a.name]); console.log(`OK organization ${a.slug} created`); }
  else if (cmd === 'create-election') { const org = (await db.query('SELECT id FROM org.organizations WHERE slug = $1', [a.org])).rows[0]; if (!org) die('no such organization');
    const e = (await db.query("INSERT INTO election.elections(org_id, status) VALUES ($1, 'DRAFT') RETURNING id", [org.id])).rows[0].id;
    await db.query("INSERT INTO ops.audit(election_id, action, detail) VALUES ($1, 'ELECTION_CREATE', $2)", [e, { via: 'staff-admin' }]);
    console.log(`OK election ${e} created (DRAFT). Build the site with VITE_ELECTION_ID=${e}; the organization's administrators set it up under Setup in /staff.`); }
  else if (cmd === 'invite') { const org = (await db.query('SELECT id FROM org.organizations WHERE slug = $1', [a.org])).rows[0]; if (!org) die('no such organization');
    const c = generateSetupCode(process.env.PEPPER); await db.query('SELECT admin.invite_staff($1, NULL, $2, $3, $4, $5, $6)', [org.id, a.name, a.username, a.role ?? 'ADMIN', c.hash, days]); show(c, a.username); }
  else if (cmd === 'reinvite') { const t = (await db.query('SELECT id, org_id FROM admin.admins WHERE username = $1', [a.username])).rows[0]; if (!t) die('no such account');
    const c = generateSetupCode(process.env.PEPPER);
    await db.query('BEGIN'); await db.query("DELETE FROM admin.staff_sessions WHERE staff_id = $1", [t.id]); await db.query("DELETE FROM admin.recovery_codes WHERE admin_id = $1", [t.id]); await db.query("DELETE FROM admin.setup_codes WHERE admin_id = $1", [t.id]);
    await db.query("UPDATE admin.admins SET status = 'INVITED', password_hash = NULL, totp_secret = NULL, pending_totp = NULL, totp_last_step = 0 WHERE id = $1", [t.id]);
    await db.query("INSERT INTO admin.setup_codes(admin_id, code_hash, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))", [t.id, c.hash, days]);
    await db.query("INSERT INTO ops.audit(action, detail) VALUES ('STAFF_REINVITE_BREAK_GLASS', $1)", [{ staff_id: t.id }]); await db.query('COMMIT'); show(c, a.username); }
  else if (cmd === 'disable') { const t = (await db.query('SELECT id FROM admin.admins WHERE username = $1', [a.username])).rows[0]; if (!t) die('no such account');
    await db.query('BEGIN'); await db.query("DELETE FROM admin.staff_sessions WHERE staff_id = $1", [t.id]); await db.query("UPDATE admin.admins SET status = 'DISABLED' WHERE id = $1", [t.id]);
    await db.query("INSERT INTO ops.audit(action, detail) VALUES ('STAFF_DISABLE_BREAK_GLASS', $1)", [{ staff_id: t.id }]); await db.query('COMMIT'); console.log(`OK ${a.username} disabled`); }
  else if (cmd === 'purge-members') { const org = (await db.query('SELECT id FROM org.organizations WHERE slug = $1', [a.org])).rows[0]; if (!org) die('no such organization');
    if (!/^[0-9]{4}$/.test(a.through ?? '')) die('usage: purge-members --org <slug> --through <graduation year> [--apply yes]');
    const r = (await db.query('SELECT admin.purge_members($1, $2, $3) AS r', [org.id, +a.through, a.apply === 'yes'])).rows[0].r;
    console.log(r.applied ? `OK erased ${r.erased} students (graduation year ${a.through} or earlier). ${r.without_graduation_year} students have no graduation year and were not touched.`
      : `Would erase ${r.would_erase} students (graduation year ${a.through} or earlier); ${r.without_graduation_year} have no graduation year and would not be touched. Nothing was deleted. Run again with --apply yes to erase.`); }
  else if (cmd === 'erase-student') { const org = (await db.query('SELECT id FROM org.organizations WHERE slug = $1', [a.org])).rows[0]; if (!org) die('no such organization'); if (!a.student) die('usage: erase-student --org <slug> --student <Student ID>');
    const found = (await db.query('SELECT admin.erase_student($1, $2) AS f', [org.id, a.student])).rows[0].f; if (found) await db.query("INSERT INTO ops.audit(election_id, action, detail) SELECT id, 'STUDENT_ERASE', '{}' FROM election.elections WHERE org_id = $1 ORDER BY id LIMIT 1", [org.id]); console.log(found ? `OK erased ${a.student}` : `nobody with Student ID ${a.student} found`); }
  else die('usage: create-org | create-election | invite | reinvite | disable | purge-members | erase-student (see the comments at the top of this file)');
} catch (e) { await db.query('ROLLBACK').catch(() => {}); die(String(e.message).replace(/^GATE:/, 'refused: ')); } finally { await db.end(); }
