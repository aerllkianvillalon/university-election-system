-- Students keep their account between elections, and their data is erased on a schedule.
--
-- org.members is one record per student per organization: the password they chose, their roll details and (optionally) their graduation year.
-- It is written automatically whenever an account is created or its password changes, and used when a later election's roll is imported:
-- a student who is on that roll and already has a member record gets an account for the new election straight away, so they sign in with the
-- password they already have and need no new voucher. (Per-election accounts and everything that points at them stay exactly as before.)
--
-- Erasure is done by the owner from the terminal (never by the web API): erase_student() for one person, purge_members() for everyone whose
-- graduation year has passed. Personal details are removed everywhere; the fact that a (now nameless) voter took part is kept so turnout and
-- the hash chain still add up.

CREATE TABLE org.members(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES org.organizations,
  student_id text NOT NULL CHECK (length(student_id) BETWEEN 1 AND 32), password_hash text NOT NULL,
  attrs jsonb NOT NULL DEFAULT '{}', email text, graduation_year int CHECK (graduation_year BETWEEN 1990 AND 2200),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, student_id));
ALTER TABLE org.members ENABLE ROW LEVEL SECURITY; REVOKE ALL ON org.members FROM PUBLIC;
ALTER TABLE identity.vouchers ADD COLUMN carried boolean NOT NULL DEFAULT false;   -- a placeholder for a student who already has an account, so setup does not ask for a voucher

-- roll attribute "graduationYear" (4 digits) is the only place the system learns when a student leaves
CREATE FUNCTION org.grad_year(a jsonb) RETURNS int LANGUAGE sql IMMUTABLE AS $$SELECT CASE WHEN coalesce(a->>'graduationYear', a->>'graduationyear') ~ '^[0-9]{4}$' THEN coalesce(a->>'graduationYear', a->>'graduationyear')::int END$$;

CREATE FUNCTION identity.sync_member() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v record;
BEGIN
  SELECT e.org_id, x.student_id, x.attrs, x.roll_email INTO v FROM election.voters x JOIN election.elections e ON e.id = x.election_id WHERE x.id = NEW.voter_id;
  INSERT INTO org.members(org_id, student_id, password_hash, attrs, email, graduation_year) VALUES (v.org_id, v.student_id, NEW.password_hash, v.attrs, v.roll_email, org.grad_year(v.attrs))
    ON CONFLICT (org_id, student_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, updated_at = now();
  RETURN NEW; END$$;
CREATE TRIGGER accounts_sync_member AFTER INSERT OR UPDATE OF password_hash ON identity.accounts FOR EACH ROW EXECUTE FUNCTION identity.sync_member();

-- Called by import_roll. Brings members' details up to date from the roll (the roll is the registrar's truth) and gives returning students an account.
CREATE FUNCTION election.carry_members(p_election uuid) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE org uuid; n int;
BEGIN
  SELECT org_id INTO org FROM election.elections WHERE id = p_election;
  UPDATE org.members m SET attrs = v.attrs, email = COALESCE(v.roll_email, m.email), graduation_year = COALESCE(org.grad_year(v.attrs), m.graduation_year), updated_at = now()
    FROM election.voters v WHERE v.election_id = p_election AND v.student_id = m.student_id AND m.org_id = org;
  WITH moved AS (
    INSERT INTO identity.accounts(voter_id, password_hash)
      SELECT v.id, m.password_hash FROM election.voters v JOIN org.members m ON m.org_id = org AND m.student_id = v.student_id
       WHERE v.election_id = p_election AND v.channel = 'ONLINE' AND NOT EXISTS (SELECT 1 FROM identity.accounts a WHERE a.voter_id = v.id)
    RETURNING voter_id), ph AS (
    INSERT INTO identity.vouchers(voter_id, voucher_hash, expires_at, used_at, carried)
      SELECT voter_id, sha256(convert_to(gen_random_uuid()::text, 'UTF8')), now(), now(), true FROM moved RETURNING 1)
  SELECT count(*) INTO n FROM ph;
  RETURN n; END$$;

CREATE OR REPLACE FUNCTION admin.import_roll(p_election uuid, p_staff uuid, p_rows jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; errs jsonb := '[]'; seen text[] := '{}'; n int; why text; carried int;
BEGIN PERFORM admin.editable(p_election, p_staff);
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) = 0 THEN RAISE EXCEPTION 'GATE:EMPTY_ROLL'; END IF;
  FOR r IN SELECT value AS v, ordinality AS i FROM jsonb_array_elements(p_rows) WITH ORDINALITY LOOP
    why := CASE
      WHEN jsonb_typeof(r.v->'studentId') IS DISTINCT FROM 'string' OR length(r.v->>'studentId') NOT BETWEEN 1 AND 32 THEN 'BAD_STUDENT_ID'
      WHEN (r.v->>'studentId') = ANY (seen) THEN 'DUPLICATE_IN_FILE'
      WHEN EXISTS (SELECT 1 FROM election.voters WHERE election_id = p_election AND student_id = r.v->>'studentId') THEN 'ALREADY_ON_ROLL'
      WHEN COALESCE(r.v->>'channel', '') NOT IN ('ONLINE','LAB') THEN 'BAD_CHANNEL'          -- every voter gets exactly one channel
      WHEN jsonb_exists(r.v, 'email') AND position('@' IN COALESCE(r.v->>'email', '')) = 0 THEN 'BAD_EMAIL'
      WHEN jsonb_exists(r.v, 'attrs') AND jsonb_typeof(r.v->'attrs') IS DISTINCT FROM 'object' THEN 'BAD_ATTRS'
      ELSE NULL END;
    IF why IS NULL THEN seen := seen || (r.v->>'studentId'); ELSE errs := errs || jsonb_build_object('row', r.i, 'reason', why); END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN RETURN jsonb_build_object('ok', false, 'errors', errs); END IF;
  INSERT INTO election.voters(election_id, student_id, channel, attrs, roll_email)
    SELECT p_election, v->>'studentId', v->>'channel', COALESCE(v->'attrs', '{}'::jsonb), v->>'email' FROM jsonb_array_elements(p_rows) v;
  GET DIAGNOSTICS n = ROW_COUNT; INSERT INTO ops.audit(staff_id, election_id, action, detail) VALUES (p_staff, p_election, 'ROLL_IMPORT', jsonb_build_object('rows', n));
  carried := election.carry_members(p_election);     -- students who registered in an earlier election keep their account
  RETURN jsonb_build_object('ok', true, 'inserted', n, 'carried', carried); END$$;

CREATE OR REPLACE FUNCTION admin.clear_roll(p_election uuid, p_staff uuid) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int;
BEGIN PERFORM admin.editable(p_election, p_staff);
  IF EXISTS (SELECT 1 FROM identity.vouchers x JOIN election.voters v ON v.id = x.voter_id WHERE v.election_id = p_election AND NOT x.carried) THEN RAISE EXCEPTION 'GATE:VOUCHERS_ISSUED'; END IF;
  DELETE FROM identity.accounts a USING election.voters v WHERE a.voter_id = v.id AND v.election_id = p_election;     -- carried-over accounts are copies; the originals stay with the member
  DELETE FROM identity.vouchers x USING election.voters v WHERE x.voter_id = v.id AND v.election_id = p_election AND x.carried;
  DELETE FROM election.voters WHERE election_id = p_election; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO ops.audit(staff_id, election_id, action, detail) VALUES (p_staff, p_election, 'ROLL_CLEAR', jsonb_build_object('rows', n)); RETURN n; END$$;

-- Removes one person's personal data from the whole organization. Owner only (not granted to app_api).
-- Their voter rows stay, nameless, so turnout and the hash chain still add up; everything that identifies or lets anyone sign in as them is deleted.
CREATE FUNCTION admin.erase_student(p_org uuid, p_student text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE mails text[]; vids uuid[]; had boolean;
BEGIN
  SELECT array_agg(v.id), array_remove(array_agg(DISTINCT v.roll_email), NULL) INTO vids, mails
    FROM election.voters v JOIN election.elections e ON e.id = v.election_id WHERE e.org_id = p_org AND v.student_id = p_student;
  mails := array_remove(coalesce(mails, '{}') || (SELECT email FROM org.members WHERE org_id = p_org AND student_id = p_student), NULL);
  had := vids IS NOT NULL OR EXISTS (SELECT 1 FROM org.members WHERE org_id = p_org AND student_id = p_student);
  IF vids IS NOT NULL THEN
    DELETE FROM identity.sessions WHERE voter_id = ANY (vids); DELETE FROM identity.reset_tokens WHERE voter_id = ANY (vids);
    DELETE FROM identity.claim_codes WHERE voter_id = ANY (vids); DELETE FROM identity.accounts WHERE voter_id = ANY (vids); DELETE FROM identity.vouchers WHERE voter_id = ANY (vids);
    UPDATE election.voters SET student_id = 'erased-' || substr(id::text, 1, 8), roll_email = NULL, attrs = '{}' WHERE id = ANY (vids);
  END IF;
  UPDATE support.requests SET student_id = NULL WHERE student_id = p_student AND election_id IN (SELECT id FROM election.elections WHERE org_id = p_org);
  DELETE FROM ops.outbox WHERE to_email = ANY (mails);
  DELETE FROM org.members WHERE org_id = p_org AND student_id = p_student;
  RETURN had; END$$;

-- Erases everyone whose graduation year is on or before p_through. With p_apply = false it only counts, so the person can look before deleting.
-- Members with no graduation year are never touched here (use erase_student for them).
CREATE FUNCTION admin.purge_members(p_org uuid, p_through int, p_apply boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s text; n int := 0; none int; el uuid;
BEGIN
  SELECT count(*) INTO none FROM org.members WHERE org_id = p_org AND graduation_year IS NULL;
  IF NOT p_apply THEN RETURN jsonb_build_object('applied', false, 'would_erase', (SELECT count(*) FROM org.members WHERE org_id = p_org AND graduation_year <= p_through), 'without_graduation_year', none); END IF;
  FOR s IN SELECT student_id FROM org.members WHERE org_id = p_org AND graduation_year <= p_through LOOP PERFORM admin.erase_student(p_org, s); n := n + 1; END LOOP;
  SELECT id INTO el FROM election.elections WHERE org_id = p_org ORDER BY id LIMIT 1;
  IF el IS NOT NULL THEN INSERT INTO ops.audit(election_id, action, detail) VALUES (el, 'MEMBERS_PURGE', jsonb_build_object('through', p_through, 'erased', n)); END IF;
  RETURN jsonb_build_object('applied', true, 'erased', n, 'without_graduation_year', none); END$$;

REVOKE ALL ON FUNCTION org.grad_year(jsonb), identity.sync_member(), election.carry_members(uuid), admin.erase_student(uuid, text), admin.purge_members(uuid, int, boolean) FROM PUBLIC;
