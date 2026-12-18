-- psql -v ON_ERROR_STOP=1 -f db/tests/first_run.sql   (empty database after all migrations; rolls back)
BEGIN;
DO $$ DECLARE el uuid; BEGIN
  ASSERT admin.needs_first_run(), 'a new installation needs first run';
  ASSERT election.site_election() IS NULL, 'no election yet';
  BEGIN PERFORM admin.first_run('Student Council', 'council', '[{"name":"A","username":"alice","hash":"01"}]', 2); ASSERT false, 'one admin accepted';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'GATE:NEED_TWO_ADMINS', 'two admins are required: ' || SQLERRM; END;
  BEGIN PERFORM admin.first_run('Student Council', 'Bad Slug', '[{"name":"A","username":"alice","hash":"01"},{"name":"B","username":"bob","hash":"02"}]', 2); ASSERT false, 'bad slug accepted';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'GATE:BAD_DETAILS', 'bad slug refused: ' || SQLERRM; END;
  BEGIN PERFORM admin.first_run('Student Council', 'council', '[{"name":"A","username":"alice","hash":"01"},{"name":"B","username":"alice","hash":"02"}]', 2); ASSERT false, 'duplicate username accepted';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'GATE:USERNAME_TAKEN', 'same username twice refused: ' || SQLERRM; END;
  ASSERT admin.needs_first_run(), 'failed attempts leave nothing behind';
  el := admin.first_run('Student Council', 'council', '[{"name":"Alice Cruz","username":"alice","hash":"0a0b"},{"name":"Bob Reyes","username":"bob","hash":"0c0d"}]', 2);
  ASSERT (SELECT status FROM election.elections WHERE id = el) = 'DRAFT', 'empty draft election';
  ASSERT (SELECT count(*) FROM admin.admins WHERE role = 'ADMIN' AND status = 'INVITED') = 2, 'two invited administrators';
  ASSERT (SELECT count(*) FROM admin.setup_codes) = 2 AND (SELECT code_hash FROM admin.setup_codes s JOIN admin.admins a ON a.id = s.admin_id WHERE a.username = 'alice') = '\x0a0b', 'one-time codes stored by hash';
  ASSERT election.site_election() = el, 'the site finds its election';
  ASSERT NOT admin.needs_first_run(), 'first run is over';
  BEGIN PERFORM admin.first_run('Other Org', 'other', '[{"name":"X","username":"xx1","hash":"01"},{"name":"Y","username":"yy1","hash":"02"}]', 2); ASSERT false, 'second run accepted';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'GATE:ALREADY_SET_UP', 'a second run is refused: ' || SQLERRM; END;
  ASSERT (SELECT count(*) FROM org.organizations) = 1, 'still one organization';
  ASSERT has_function_privilege('app_api', 'admin.first_run(text,text,jsonb,int)', 'EXECUTE') AND NOT has_function_privilege('public', 'admin.first_run(text,text,jsonb,int)', 'EXECUTE'), 'only the API account may call it';
END $$;
ROLLBACK;
