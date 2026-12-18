// First run from the browser. Works once, on an empty installation, and only for the person who knows BOOTSTRAP_TOKEN (set by whoever installed the system).
export const slugify = (name) => String(name).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
export const tokenOk = (given, expected, crypto) => {
  if (typeof given !== 'string' || !expected) return false;
  const a = crypto.createHash('sha256').update(given.trim()).digest(), b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b); };
export const cleanUsername = (v) => String(v ?? '').trim().toLowerCase();
const MESSAGES = {
  ALREADY_SET_UP: 'This system has already been set up. Sign in at the staff page instead.',
  BAD_DETAILS: 'Check the names. The organization needs 2 to 80 characters, and each username 3 to 32 lowercase letters, numbers, dots, dashes or underscores.',
  NEED_TWO_ADMINS: 'Add two administrators. Locking an election needs a second person to approve.',
  USERNAME_TAKEN: 'Each administrator needs a different username.' };
export function mountFirstRun(app, { pool, allow, tooMany, crypto, NOT_FOUND, generateSetupCode }) {
  const TOKEN = process.env.BOOTSTRAP_TOKEN, PEPPER = process.env.PEPPER, ENABLED = typeof TOKEN === 'string' && TOKEN.length >= 16;
  if (TOKEN !== undefined && !ENABLED) throw new Error('BOOTSTRAP_TOKEN must be at least 16 characters');
  const empty = async () => (await pool.query('SELECT admin.needs_first_run() AS n')).rows[0].n;
  // What the site needs to start: which election it is for, and whether the first-run page should be offered.
  app.get('/api/site', async (req, res) => {
    if (!(await allow(`site:ip:${req.ip}`, 120, 60))) return tooMany(res);
    const electionId = (await pool.query('SELECT election.site_election() AS e')).rows[0].e;
    const isEmpty = await empty();
    res.set('Cache-Control', 'no-store').json({ electionId, firstRun: ENABLED && isEmpty, empty: isEmpty, enabled: ENABLED }); });
  app.post('/api/first-run', async (req, res) => {
    if (!ENABLED || !(await empty())) return res.status(404).json(NOT_FOUND);
    if (!(await allow('setup:ip:firstrun:' + req.ip, 8, 600)) || !(await allow('setup:firstrun', 40, 3600))) return tooMany(res);
    const b = req.body || {};
    if (!tokenOk(b.token, TOKEN, crypto)) return res.status(403).json({ error: { code: 'BAD_TOKEN', message: 'That setup key is not right. It is the BOOTSTRAP_TOKEN set by whoever installed the system.' } });
    const orgName = String(b.orgName ?? '').trim(), slug = slugify(orgName);
    const admins = Array.isArray(b.admins) ? b.admins.slice(0, 6).map((a) => ({ name: String(a?.name ?? '').trim(), username: cleanUsername(a?.username), ...generateSetupCode(PEPPER) })) : [];
    const fail = (code) => res.status(code === 'ALREADY_SET_UP' ? 409 : 400).json({ error: { code, message: MESSAGES[code] ?? 'We couldn’t set up the election.' } });
    if (!orgName || !slug) return fail('BAD_DETAILS');
    const DAYS = 3;
    try {
      const el = (await pool.query('SELECT admin.first_run($1,$2,$3::jsonb,$4) AS e', [orgName, slug, JSON.stringify(admins.map((a) => ({ name: a.name, username: a.username, hash: a.hash.toString('hex') }))), DAYS])).rows[0].e;
      res.set('Cache-Control', 'no-store').json({ electionId: el, days: DAYS, admins: admins.map((a) => ({ name: a.name, username: a.username, code: a.code })) });
    } catch (e) { const m = /GATE:([A-Z_]+)/.exec(String(e.message)); if (m) return fail(m[1]); if (e.code === '23514') return fail('BAD_DETAILS'); if (e.code === '23505') return fail('BAD_DETAILS'); throw e; } });
}
