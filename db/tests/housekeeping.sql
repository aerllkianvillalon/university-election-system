-- psql -v ON_ERROR_STOP=1 -f db/tests/housekeeping.sql   (after all migrations; rolls back, leaves nothing behind)
BEGIN;
INSERT INTO org.organizations(slug,name) VALUES('hk-t','T');
INSERT INTO election.elections(org_id,status,opens_at,closes_at) SELECT id,'OPEN',now()-interval '1h',now()+interval '1h' FROM org.organizations WHERE slug='hk-t';
INSERT INTO election.voters(election_id,student_id,channel) SELECT id,'hk-1','ONLINE' FROM election.elections WHERE org_id=(SELECT id FROM org.organizations WHERE slug='hk-t');
INSERT INTO identity.sessions(id_hash,voter_id,election_id,expires_at)
  SELECT v.h, x.id, x.election_id, now()+v.d FROM election.voters x, (VALUES ('\x01'::bytea, interval '10 minutes'), ('\x02', interval '-5 minutes'), ('\x03', interval '-3 hours')) v(h,d) WHERE x.student_id='hk-1';
INSERT INTO security.rate_limits VALUES ('hk:fresh',1,now()), ('hk:old',1,now()-interval '3 days');
INSERT INTO identity.reset_tokens(token_hash,voter_id,expires_at,used_at)
  SELECT v.h, x.id, now()+v.e, v.u FROM election.voters x, (VALUES ('\x11'::bytea, interval '10 minutes', NULL::timestamptz), ('\x12', interval '-2 days', NULL), ('\x13', interval '-2 days', now()-interval '2 days'), ('\x14', interval '-2 days', now()-interval '1 hour')) v(h,e,u) WHERE x.student_id='hk-1';
DO $$ DECLARE r jsonb; BEGIN
  r := security.purge_expired();
  ASSERT (SELECT count(*) FROM identity.sessions WHERE id_hash IN ('\x01','\x02','\x03')) = 2, 'only the session that ended hours ago is removed';
  ASSERT NOT EXISTS (SELECT 1 FROM identity.sessions WHERE id_hash='\x03'), 'old session gone';
  ASSERT EXISTS (SELECT 1 FROM identity.sessions WHERE id_hash='\x02'), 'a session that ended minutes ago stays (an hour of grace)';
  ASSERT EXISTS (SELECT 1 FROM security.rate_limits WHERE key='hk:fresh') AND NOT EXISTS (SELECT 1 FROM security.rate_limits WHERE key='hk:old'), 'rate limits: old window removed, fresh kept';
  ASSERT (SELECT array_agg(token_hash ORDER BY token_hash) FROM identity.reset_tokens WHERE token_hash IN ('\x11','\x12','\x13','\x14')) = ARRAY['\x11'::bytea,'\x14'::bytea], 'live link and a link used an hour ago stay; old expired and old used go';
  ASSERT (r->>'sessions')::int = 1 AND (r->>'resetTokens')::int = 2, 'it reports what it removed';
  ASSERT security.purge_expired() = jsonb_build_object('sessions',0,'staffSessions',0,'rateLimits',0,'resetTokens',0,'sentEmails',0), 'a second run removes nothing';
  ASSERT has_function_privilege('app_api','security.purge_expired()','EXECUTE'), 'the API account may run it';
  ASSERT NOT has_function_privilege('public','security.purge_expired()','EXECUTE'), 'nobody else may';
END $$;
ROLLBACK;
