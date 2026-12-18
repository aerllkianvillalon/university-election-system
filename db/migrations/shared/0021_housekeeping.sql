-- Housekeeping and one missing index.
-- Before this: expired voter and staff sessions, old rate-limit counters, used or expired reset links and sent emails were never deleted,
-- so the tables only grew (the rate-limit table gets one row per IP and per Student ID). And resetting a password deleted that voter's
-- sessions with a full table scan, because sessions were indexed by id only.

CREATE INDEX IF NOT EXISTS sessions_voter_idx ON identity.sessions (voter_id);

-- Safe to run at any time and as often as you like. Only rows that can no longer matter are removed:
--   sessions and staff sessions that ended more than an hour ago,
--   rate-limit counters whose window is over (the longest window in use is 24 hours, so 2 days is generous),
--   reset links that expired or were used more than a day ago,
--   emails that were sent more than 30 days ago.
-- It never touches ballots, participation, the audit log, claim codes, vouchers or accounts.
CREATE FUNCTION security.purge_expired() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s int; ss int; r int; t int; o int;
BEGIN
  DELETE FROM identity.sessions WHERE expires_at < now() - interval '1 hour';                          GET DIAGNOSTICS s = ROW_COUNT;
  DELETE FROM admin.staff_sessions WHERE expires_at < now() - interval '1 hour';                       GET DIAGNOSTICS ss = ROW_COUNT;
  DELETE FROM security.rate_limits WHERE window_start < now() - interval '2 days';                     GET DIAGNOSTICS r = ROW_COUNT;
  DELETE FROM identity.reset_tokens WHERE COALESCE(used_at, expires_at) < now() - interval '1 day';    GET DIAGNOSTICS t = ROW_COUNT;
  DELETE FROM ops.outbox WHERE sent_at IS NOT NULL AND sent_at < now() - interval '30 days';           GET DIAGNOSTICS o = ROW_COUNT;
  RETURN jsonb_build_object('sessions', s, 'staffSessions', ss, 'rateLimits', r, 'resetTokens', t, 'sentEmails', o);
END$$;
REVOKE ALL ON FUNCTION security.purge_expired() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.purge_expired() TO app_api;
