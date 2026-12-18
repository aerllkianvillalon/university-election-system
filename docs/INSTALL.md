# Install guide (for the IT office)

You do this once per election site. After it, the Electoral Committee runs everything from the browser (see `COMMITTEE_GUIDE.md`). Plan about an hour.

## 1. What you need
- A server with Node 20+, pnpm, and PostgreSQL 14+ (the same machine is fine for a campus election).
- A web address with HTTPS (a reverse proxy such as nginx or Caddy in front of the site and the API).
- Five key holders for the key ceremony (step 2). Three of the five are needed later to count the votes.

## 2. Make the election keys (before you start the API)
The API needs the election's public key at start, so do the ceremony first, on a machine that is not the web server:

Easiest: build the offline page once (`cd packages/count && npm install && node build.mjs`), copy `dist/count.html` to an offline computer, open it and choose **Make keys**. The command line does the same:

```bash
node packages/cli/ev.mjs keygen --out ./keys
```

This writes `election.pub`, `signing.pub`, `signing.key` and `share-1.txt` to `share-5.txt`.
- Give each of the five key holders one `share-N.txt`, on their own USB drive or in a password manager. Then delete the shares from the machine. Any three shares can count the votes; fewer cannot.
- Keep `signing.key` with the committee chair. It signs the final results.
- `election.pub` goes into the server settings (step 4). `election.pub` and `signing.pub` are also pasted into the Setup tab later. They are public.

## 3. Database
1. Create a database and run every file in `db/migrations/shared/` in order (`0001` … `0022`) as a database owner.
2. **Set the API account's password now.** The migrations create the account `app_api` without a password, so it cannot be used until you set one:
   `ALTER ROLE app_api WITH PASSWORD '<a long random password>';`
3. The API connects as `app_api` (it can only call the approved database functions). The terminal tools (`ev export-ballots`, `staff-admin.mjs`) use the owner account and must never run on the web server.

## 4. Settings for the API
Set these as environment variables for `node server/index.mjs` (it listens on 127.0.0.1:3001; put your proxy in front):

| Setting | What to put |
| --- | --- |
| `DATABASE_URL` | `postgresql://app_api:<password>@127.0.0.1/<database>` |
| `PEPPER`, `REQUEST_KEY`, `RECEIPT_KEY` | three different long random values (for example `openssl rand -hex 32`). Back them up, and never change them during an election |
| `STAFF_KEY` | 64 hex characters (`openssl rand -hex 32`). Turns on the staff console |
| `ELECTION_PUBKEY` | the contents of `election.pub` |
| `BOOTSTRAP_TOKEN` | a setup key of at least 16 characters, for the first-run page. Remove it after setup |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` when behind one proxy (needed so rate limits see the real address) |
| `RATE_IP_FACTOR` | optional, for example `20`, when many students share one campus address |
| `BALLOT_ORDER` | optional, `random` shows each voter a different candidate order |
| `ANTHROPIC_API_KEY` | optional, turns on the Help chat. Get privacy approval first |

## 5. Build and run the site
```bash
pnpm install && (cd server && npm install)
pnpm build          # do not set VITE_ELECTION_ID: the site finds its election by itself
```
Serve the files in `dist/` and send `/api` to the API. Keep the API running with your service manager (systemd, pm2).

## 6. Hand over
1. Open the site. It shows **Set up your election**. Give the `BOOTSTRAP_TOKEN` value to the committee chair, in person.
2. The chair enters it with the organization name and two administrators. They print the one-time codes.
3. When both administrators have set up their accounts, remove `BOOTSTRAP_TOKEN` and restart the API.

## 7. Before election day
- Back up the database and rehearse restoring it.
- Run `bash server/run-all.sh` and the Playwright suite (`pnpm test:live`) on a copy.
- Rehearse the whole election once with a throw-away database and a handful of test voters.
- Test the expected number of voters at the same time (load test).

## Yearly: delete graduated students
After each graduation, run (owner database account):
```bash
node server/staff-admin.mjs purge-members --org <slug> --through 2026            # shows how many would be erased
node server/staff-admin.mjs purge-members --org <slug> --through 2026 --apply yes  # erases them
node server/staff-admin.mjs erase-student --org <slug> --student <Student ID>        # one person, on request
```
Students are matched by the `graduationYear` column of the voter roll; students without one are never erased automatically.

## Not covered here
One site serves one election. Running several organizations on one installation is not supported yet. In-lab voting is switched off (see `LAB_LATER.md`).
