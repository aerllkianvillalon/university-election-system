-- psql -v ON_ERROR_STOP=1 -f db/tests/turnout_details.sql   (empty database after all migrations; rolls back)
BEGIN;
DO $$
DECLARE e uuid; st uuid; org uuid; r jsonb; v1 uuid; v2 uuid; v3 uuid; other uuid; ost uuid;
BEGIN
  e := admin.first_run('Student Council', 'council', '[{"name":"A","username":"alice","hash":"01"},{"name":"B","username":"bobby","hash":"02"}]', 2);
  SELECT id INTO st FROM admin.admins WHERE username = 'alice'; SELECT org_id INTO org FROM election.elections WHERE id = e;
  PERFORM admin.import_roll(e, st, '[{"studentId":"1","channel":"ONLINE","attrs":{"program":"BSIT","year":"1","section":"A"}},
    {"studentId":"2","channel":"ONLINE","attrs":{"program":"BSIT","year":"2","section":"A"}},
    {"studentId":"3","channel":"ONLINE","attrs":{"program":"BSED","year":"1"}},
    {"studentId":"4","channel":"LAB","attrs":{"program":"BSED","year":"1","section":"B"}},
    {"studentId":"5","channel":"ONLINE"}]');
  SELECT id INTO v1 FROM election.voters WHERE election_id = e AND student_id = '1'; SELECT id INTO v2 FROM election.voters WHERE election_id = e AND student_id = '2'; SELECT id INTO v3 FROM election.voters WHERE election_id = e AND student_id = '4';
  INSERT INTO identity.vouchers(voter_id, voucher_hash, expires_at) VALUES (v1, '\x01', now() + interval '1 day');
  PERFORM identity.register(e, '1', '\x01', 'h');
  INSERT INTO participation.participation(election_id, voter_id, channel, hour_bucket, request_hash) VALUES
    (e, v1, 'ONLINE', '2026-12-03 02:00+00', '\x01'), (e, v2, 'ONLINE', '2026-12-03 02:00+00', '\x02'), (e, v3, 'LAB', '2026-12-03 05:00+00', '\x03');
  r := admin.turnout_details(e, st);
  ASSERT r->'groups'->'program' = '[{"value":"BSED","eligible":2,"voted":1},{"value":"BSIT","eligible":2,"voted":2}]'::jsonb, 'by program: ' || (r->'groups'->'program')::text;
  ASSERT r->'groups'->'year' = '[{"value":"1","eligible":3,"voted":2},{"value":"2","eligible":1,"voted":1}]'::jsonb, 'by year: ' || (r->'groups'->'year')::text;
  ASSERT jsonb_array_length(r->'groups'->'section') = 2, 'section groups';
  ASSERT r->'hourly' = '[{"hour":"2026-12-03T02:00:00+00:00","online":2,"lab":0},{"hour":"2026-12-03T05:00:00+00:00","online":0,"lab":1}]'::jsonb, 'hourly: ' || (r->'hourly')::text;
  ASSERT (r->>'noGroup')::int = 1, 'one voter has no program';
  -- who voted
  r := admin.voter_status(e, st, ' 1 '); ASSERT r = '{"onRoll":true,"registered":true,"voted":true,"channel":"ONLINE"}'::jsonb, 'voted: ' || r::text;
  r := admin.voter_status(e, st, '3'); ASSERT (r->>'voted')::boolean = false AND (r->>'registered')::boolean = false AND (r->>'onRoll')::boolean, 'on roll, no account, not voted: ' || r::text;
  r := admin.voter_status(e, st, '999'); ASSERT (r->>'onRoll')::boolean = false AND (r->>'voted')::boolean = false, 'unknown ID';
  r := admin.voter_status(e, st, '4'); ASSERT (r->>'voted')::boolean AND r->>'channel' = 'LAB', 'lab voter';
  ASSERT (SELECT count(*) FROM ops.audit WHERE action = 'VOTER_LOOKUP' AND staff_id = st) = 4, 'every lookup is logged';
  ASSERT (SELECT detail->>'studentId' FROM ops.audit WHERE action = 'VOTER_LOOKUP' ORDER BY id LIMIT 1) = '1', 'with the ID that was looked up';
  BEGIN PERFORM admin.voter_status(e, st, ''); ASSERT false, 'empty ID accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'GATE:BAD_STUDENT_ID', SQLERRM; END;
  BEGIN PERFORM admin.voter_status(e, st, repeat('x', 40)); ASSERT false, 'long ID accepted'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'GATE:BAD_STUDENT_ID', SQLERRM; END;
  -- another organization's staff see nothing of this election
  INSERT INTO org.organizations(slug, name) VALUES ('other', 'Other') RETURNING id INTO other;
  SELECT admin.invite_staff(other, NULL, 'Z', 'zed', 'ADMIN', '\x09', 2) INTO ost;
  BEGIN PERFORM admin.voter_status(e, ost, '1'); ASSERT false, 'other org looked up'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'FORBIDDEN', SQLERRM; END;
  BEGIN PERFORM admin.turnout_details(e, ost); ASSERT false, 'other org saw turnout'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'FORBIDDEN', SQLERRM; END;
  ASSERT has_function_privilege('app_api', 'admin.voter_status(uuid,uuid,text)', 'EXECUTE') AND NOT has_function_privilege('public', 'admin.voter_status(uuid,uuid,text)', 'EXECUTE'), 'privileges';
END $$;
ROLLBACK;
