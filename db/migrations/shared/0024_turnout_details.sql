-- Staff views while voting runs. None of these can show how anyone voted (ballots are encrypted and not linked to voters); they use only the participation
-- record (who took part, hour only) and the roll.

-- Turnout by course / year / section, and by hour. p_hours = what the chart needs: one row per hour that had any votes (the page fills in the empty hours).
CREATE FUNCTION admin.turnout_details(p_election uuid, p_staff uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text; groups jsonb := '{}'::jsonb;
BEGIN IF NOT admin.same_org(p_election, p_staff) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  FOREACH k IN ARRAY ARRAY['program','year','section'] LOOP
    groups := groups || jsonb_build_object(k, COALESCE((
      SELECT jsonb_agg(jsonb_build_object('value', g.val, 'eligible', g.eligible, 'voted', g.voted) ORDER BY g.val)
        FROM (SELECT v.attrs->>k AS val, count(*) AS eligible, count(p.voter_id) AS voted
                FROM election.voters v LEFT JOIN (SELECT DISTINCT voter_id FROM participation.participation WHERE election_id = p_election) p ON p.voter_id = v.id
               WHERE v.election_id = p_election AND length(COALESCE(v.attrs->>k, '')) BETWEEN 1 AND 40
               GROUP BY v.attrs->>k ORDER BY v.attrs->>k LIMIT 60) g), '[]'::jsonb));
  END LOOP;
  RETURN jsonb_build_object('groups', groups,
    'noGroup', (SELECT count(*) FROM election.voters v WHERE v.election_id = p_election AND length(COALESCE(v.attrs->>'program', '')) = 0),
    'hourly', COALESCE((SELECT jsonb_agg(jsonb_build_object('hour', h.hour, 'online', h.online, 'lab', h.lab) ORDER BY h.hour)
        FROM (SELECT hour_bucket AS hour, count(*) FILTER (WHERE channel = 'ONLINE') AS online, count(*) FILTER (WHERE channel = 'LAB') AS lab
                FROM participation.participation WHERE election_id = p_election GROUP BY hour_bucket) h), '[]'::jsonb)); END$$;

-- Has this Student ID voted? Exact ID only (no search by part, no lists), and every lookup is written to the activity log with who asked.
-- Answers: onRoll, registered (has an account), voted. Never anything about the ballot.
CREATE FUNCTION admin.voter_status(p_election uuid, p_staff uuid, p_student text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v record;
BEGIN IF NOT admin.same_org(p_election, p_staff) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF p_student IS NULL OR length(btrim(p_student)) NOT BETWEEN 1 AND 32 THEN RAISE EXCEPTION 'GATE:BAD_STUDENT_ID'; END IF;
  SELECT x.id, x.channel, EXISTS (SELECT 1 FROM identity.accounts a WHERE a.voter_id = x.id) AS registered,
         EXISTS (SELECT 1 FROM participation.participation p WHERE p.election_id = p_election AND p.voter_id = x.id) AS voted
    INTO v FROM election.voters x WHERE x.election_id = p_election AND x.student_id = btrim(p_student);
  INSERT INTO ops.audit(staff_id, election_id, action, detail) VALUES (p_staff, p_election, 'VOTER_LOOKUP', jsonb_build_object('studentId', btrim(p_student), 'found', v.id IS NOT NULL));
  IF v.id IS NULL THEN RETURN jsonb_build_object('onRoll', false, 'registered', false, 'voted', false, 'channel', NULL); END IF;
  RETURN jsonb_build_object('onRoll', true, 'registered', v.registered OR v.channel = 'LAB', 'voted', v.voted, 'channel', v.channel); END$$;

REVOKE ALL ON FUNCTION admin.turnout_details(uuid, uuid), admin.voter_status(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.turnout_details(uuid, uuid), admin.voter_status(uuid, uuid, text) TO app_api;
