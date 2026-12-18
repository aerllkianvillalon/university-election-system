-- First run: lets a brand-new installation be started from the browser instead of the terminal (staff-admin.mjs create-org / create-election / invite).
-- It works exactly once. As soon as any organization exists these functions refuse, so nobody can create a second organization or take over a live one.
-- The API additionally requires a secret (BOOTSTRAP_TOKEN) that only the person who installed the system knows.

-- True while the installation is empty.
CREATE FUNCTION admin.needs_first_run() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$SELECT NOT EXISTS (SELECT 1 FROM org.organizations)$$;

-- The election this site is for, when there is exactly one that is not archived (so a site that was not built with VITE_ELECTION_ID can find it).
CREATE FUNCTION election.site_election() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END FROM election.elections WHERE status <> 'ARCHIVED'$$;

-- Creates the organization, an empty DRAFT election and at least two administrators (each with a one-time setup code; hashes are made by the API).
-- p_admins: [{"name": "...", "username": "...", "hash": "<hex of the setup-code hash>"}, ...]. Two are required because locking an election needs a second person.
CREATE FUNCTION admin.first_run(p_org_name text, p_slug text, p_admins jsonb, p_days int) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE org uuid; el uuid; a jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('first_run'));                         -- two browsers at once: one wins, the other sees the system already started
  IF EXISTS (SELECT 1 FROM org.organizations) THEN RAISE EXCEPTION 'GATE:ALREADY_SET_UP'; END IF;
  IF length(coalesce(p_org_name, '')) NOT BETWEEN 2 AND 80 OR p_slug !~ '^[a-z0-9-]{2,40}$' THEN RAISE EXCEPTION 'GATE:BAD_DETAILS'; END IF;
  IF jsonb_typeof(p_admins) <> 'array' OR jsonb_array_length(p_admins) < 2 OR jsonb_array_length(p_admins) > 6 THEN RAISE EXCEPTION 'GATE:NEED_TWO_ADMINS'; END IF;
  IF (SELECT count(DISTINCT x->>'username') FROM jsonb_array_elements(p_admins) x) <> jsonb_array_length(p_admins) THEN RAISE EXCEPTION 'GATE:USERNAME_TAKEN'; END IF;
  INSERT INTO org.organizations(slug, name) VALUES (p_slug, p_org_name) RETURNING id INTO org;
  INSERT INTO election.elections(org_id, status) VALUES (org, 'DRAFT') RETURNING id INTO el;
  INSERT INTO ops.audit(election_id, action, detail) VALUES (el, 'ELECTION_CREATE', jsonb_build_object('via', 'first-run'));
  FOR a IN SELECT * FROM jsonb_array_elements(p_admins) LOOP
    PERFORM admin.invite_staff(org, NULL, a->>'name', a->>'username', 'ADMIN', decode(a->>'hash', 'hex'), p_days);
  END LOOP;
  RETURN el; END$$;

REVOKE ALL ON FUNCTION admin.needs_first_run(), election.site_election(), admin.first_run(text, text, jsonb, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.needs_first_run(), election.site_election(), admin.first_run(text, text, jsonb, int) TO app_api;
