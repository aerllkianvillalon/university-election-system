-- psql -v ON_ERROR_STOP=1 -f db/tests/members.sql   (empty database after all migrations; rolls back)
-- A student keeps their account across elections; erasing removes personal data but keeps turnout.
BEGIN;
DO $$
DECLARE e1 uuid; e2 uuid; e3 uuid; org uuid; st uuid; r jsonb; vid uuid; n int; pw text;
  row_ jsonb := '[{"studentId":"2026-001","channel":"ONLINE","email":"alice@x.edu","attrs":{"program":"BSIT","year":"4","section":"A","graduationYear":"2026"}},
                  {"studentId":"2026-002","channel":"ONLINE","email":"bob@x.edu","attrs":{"program":"BSED","year":"2","section":"B","graduationYear":"2028"}}]';
BEGIN
  e1 := admin.first_run('Student Council', 'council', '[{"name":"A","username":"alice","hash":"01"},{"name":"B","username":"bobby","hash":"02"}]', 2);
  SELECT org_id INTO org FROM election.elections WHERE id = e1; SELECT id INTO st FROM admin.admins WHERE username = 'alice';
  r := admin.import_roll(e1, st, row_); ASSERT (r->>'inserted')::int = 2 AND (r->>'carried')::int = 0, 'first election: nobody to carry yet';
  -- Alice and Bob register with vouchers
  INSERT INTO identity.vouchers(voter_id, voucher_hash, expires_at) SELECT id, sha256(convert_to(student_id, 'UTF8')), now() + interval '1 day' FROM election.voters WHERE election_id = e1;
  ASSERT identity.register(e1, '2026-001', sha256(convert_to('2026-001', 'UTF8')), 'hash-alice-1') IS NOT NULL, 'alice registers';
  ASSERT identity.register(e1, '2026-002', sha256(convert_to('2026-002', 'UTF8')), 'hash-bob-1') IS NOT NULL, 'bob registers';
  ASSERT (SELECT count(*) FROM org.members WHERE org_id = org) = 2, 'both are remembered';
  ASSERT (SELECT graduation_year FROM org.members WHERE student_id = '2026-001') = 2026, 'graduation year read from the roll';
  SELECT id INTO vid FROM election.voters WHERE election_id = e1 AND student_id = '2026-001';
  INSERT INTO participation.participation(election_id, voter_id, channel, hour_bucket, request_hash) VALUES (e1, vid, 'ONLINE', date_trunc('hour', now()), '\x01');
  -- second election, same organization
  INSERT INTO election.elections(org_id, status) VALUES (org, 'DRAFT') RETURNING id INTO e2;
  r := admin.import_roll(e2, st, row_ || '[{"studentId":"2029-003","channel":"ONLINE","email":"dana@x.edu","attrs":{"program":"BSIT","year":"1","section":"A","graduationYear":"2030"}}]'::jsonb);
  ASSERT (r->>'inserted')::int = 3 AND (r->>'carried')::int = 2, 'two returning students carried, the new one not: ' || r::text;
  SELECT password_hash INTO pw FROM identity.accounts a JOIN election.voters v ON v.id = a.voter_id WHERE v.election_id = e2 AND v.student_id = '2026-001';
  ASSERT pw = 'hash-alice-1', 'same password in the new election';
  ASSERT (SELECT count(*) FROM election.voters v WHERE v.election_id = e2 AND NOT EXISTS (SELECT 1 FROM identity.vouchers x WHERE x.voter_id = v.id)) = 1, 'only the new student still needs a voucher';
  ASSERT identity.register(e2, '2026-001', sha256(convert_to('guess', 'UTF8')), 'attacker') IS NULL, 'a carried student cannot be registered again by someone else';
  -- a password reset in the new election is remembered for the next one
  UPDATE identity.accounts SET password_hash = 'hash-alice-2' WHERE voter_id = (SELECT id FROM election.voters WHERE election_id = e2 AND student_id = '2026-001');
  ASSERT (SELECT password_hash FROM org.members WHERE student_id = '2026-001') = 'hash-alice-2', 'new password remembered';
  -- start over with the roll: allowed, because the only vouchers are carried placeholders
  ASSERT admin.clear_roll(e2, st) = 3, 'roll can be cleared again';
  ASSERT (SELECT count(*) FROM identity.accounts a JOIN election.voters v ON v.id = a.voter_id WHERE v.election_id = e2) = 0, 'no leftovers';
  ASSERT (SELECT count(*) FROM org.members WHERE org_id = org) = 2, 'members unaffected by clearing a roll';
  r := admin.import_roll(e2, st, row_); ASSERT (r->>'carried')::int = 2, 'carried again after re-import';
  -- erasing
  r := admin.purge_members(org, 2026, false); ASSERT (r->>'would_erase')::int = 1 AND (r->>'applied')::boolean = false, 'dry run counts without deleting: ' || r::text;
  ASSERT (SELECT count(*) FROM org.members) = 2, 'dry run deleted nothing';
  r := admin.purge_members(org, 2026, true); ASSERT (r->>'erased')::int = 1, 'one student erased';
  ASSERT NOT EXISTS (SELECT 1 FROM org.members WHERE student_id = '2026-001'), 'member record gone';
  ASSERT NOT EXISTS (SELECT 1 FROM election.voters WHERE student_id = '2026-001' OR roll_email = 'alice@x.edu'), 'no trace in any election roll';
  ASSERT NOT EXISTS (SELECT 1 FROM identity.accounts a JOIN election.voters v ON v.id = a.voter_id WHERE v.id = vid), 'her account is gone';
  ASSERT (SELECT count(*) FROM participation.participation WHERE election_id = e1) = 1, 'turnout still counts her vote';
  ASSERT (SELECT attrs FROM election.voters WHERE id = vid) = '{}' AND (SELECT student_id FROM election.voters WHERE id = vid) LIKE 'erased-%', 'row is nameless';
  ASSERT EXISTS (SELECT 1 FROM org.members WHERE student_id = '2026-002') AND EXISTS (SELECT 1 FROM identity.accounts a JOIN election.voters v ON v.id = a.voter_id WHERE v.student_id = '2026-002'), 'bob untouched';
  ASSERT EXISTS (SELECT 1 FROM ops.audit WHERE action = 'MEMBERS_PURGE'), 'the purge is in the activity log';
  -- the same Student ID appearing later is a new person: no account carried
  INSERT INTO election.elections(org_id, status) VALUES (org, 'DRAFT') RETURNING id INTO e3;
  r := admin.import_roll(e3, st, row_); ASSERT (r->>'carried')::int = 1, 'only bob carried; the erased ID starts fresh';
  ASSERT admin.erase_student(org, '2026-002') AND NOT admin.erase_student(org, 'nobody'), 'single erase reports whether anyone was found';
  -- only the owner can do this
  ASSERT NOT has_function_privilege('app_api', 'admin.erase_student(uuid,text)', 'EXECUTE') AND NOT has_function_privilege('app_api', 'admin.purge_members(uuid,int,boolean)', 'EXECUTE'), 'the API cannot erase';
  ASSERT NOT has_table_privilege('app_api', 'org.members', 'SELECT'), 'the API cannot read members';
  ASSERT has_function_privilege('app_api', 'admin.import_roll(uuid,uuid,jsonb)', 'EXECUTE'), 'import_roll is still callable by the API';
END $$;
ROLLBACK;
