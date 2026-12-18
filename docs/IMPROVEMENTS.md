# Efficiency, usability and usefulness changes

## Fewer requests
- **One CSRF token per session** instead of a fresh one before every sign-in, vote and staff click (`src/lib/api/csrf.ts`). A stale token is renewed and the write sent once more, only when the server says the token was the reason.
- **Shared page data**: the election and ballot (`/info`, `/ballot`) and `/api/me` are shared for 8 seconds, so moving between Home, Candidates, Status and Vote no longer repeats them. Signing in, signing out and voting clear the cache. The vote itself never uses it.
- **Receipt checks back off** (4 s, 6 s, 9 s … 30 s), pause in a hidden tab and stop after 30 asks, instead of every 5 s. The receipt now flips to "sealed" as soon as the server says so (before, it showed one check late).

## Database
- `0021_housekeeping.sql`: `security.purge_expired()` removes expired sessions, old rate-limit counters, old reset links and sent emails older than 30 days. It never touches ballots, participation, audit log, claim codes or accounts. The API runs it at start and hourly. New index on `identity.sessions(voter_id)` (password reset used a full scan). Test: `db/tests/housekeeping.sql`.

## Server
- `GET /api/health` for uptime monitors (200 only if the database answers).
- `/api/me` returns the voter's own Student ID.
- **`BALLOT_ORDER=random`** gives each voter their own stable candidate order (same voter, same order on reload; nothing stored). Default is `alpha`, the old behaviour. Turning it on is a committee decision (alphabetical order favours names at the top).
- **`RATE_IP_FACTOR`** (1 to 1000, default 1) multiplies the per-IP limits on voter routes. Campus Wi-Fi puts many students behind one address; at the default, 20 registrations per hour per address would lock most of them out. Per-Student-ID, staff and assistant limits never change. Pick the number with the committee (for example 20 if one address serves a few hundred students).

## What voters see
- Header shows "Signed in as <Student ID>" (in the menu on phones), so on a shared computer it is obvious whose session is open.
- Election page no longer says "2026 election" and no longer sends online voters to a proctor station; it points to the help forms and the Electoral Committee.

## Tests added
`server/order.test.mjs`, `tests/csrf.test.ts`, `tests/client-cache.test.mjs` (needs `esbuild`, which ships with Vite), `db/tests/housekeeping.sql`.
Run: `node --test server/order.test.mjs tests/csrf.test.ts tests/client-cache.test.mjs`.

## Not verified here
This workspace had no network, so the API and the React app could not be installed, built or run. Checked instead: all 21 migrations on Postgres 16 plus the housekeeping test, the new unit tests, strict TypeScript on the API client files, and syntax checks on `index.mjs` and `App.tsx`. **Before deploying run** `npm run build`, the existing `server/*-test.sh` scripts and the Playwright suite (the header and Election page text changed).

---

# Visual redesign (`src/styles/redesign.css`)

One new stylesheet, loaded after `tokens.css` in `src/main.tsx`. No component was rewritten, so it can be reverted by removing that import. Before and after screenshots are in `docs/design/`.

**Direction:** a ballot paper made precise. Cool neutral paper, ink type, hairline borders and a single teal accent that only appears where something can be acted on or is selected.
References: Linear (tight type, hairlines, flat controls), Stripe (restrained surfaces), GOV.UK Design System (large choice rows, plain forms), AIGA ballot-design guidance (one task per screen, an unmistakable mark).

- **Ballot:** candidates are large rows with a square tick box, not tall gradient cards, so a three-candidate contest fits on a phone screen. Selected = tinted row, teal border, filled tick. The position is not repeated on each row (it is the heading).
- **Home hero:** the one bold moment: ink panel, serif headline, a ballot sketched in CSS. The "How voting works" steps are one bordered strip (the content is a real sequence); the ghost 01/02/03 numerals and colored badges are gone.
- **System:** Inter for all headings (Fraunces only on the home and sign-in headlines), 10px controls and 14px cards, flat buttons with no pressed-3D shadow, dotted page background removed, sentence-case labels instead of tracked capitals, one-color icon badges, 48px inputs with a clear focus ring, visible keyboard focus, reduced motion respected.
- **Dark mode** is re-tuned to the same system (`.theme-dark`).
- **Code touched:** `avatar()` in `client.ts` now draws a square initials tile (the old wide banner was cropped badly in a circle) and candidate position tags are no longer forced to capitals.

Checked in Chromium at 1280 px and 390 px, light and dark, against the real built app with fake data. Not checked: the full Playwright suite, the staff console pages (they inherit the new tokens but I did not review each screen), and the contrast of every state (key text pairs measured at 5.9:1 or better).

**Second pass:** the review page now shows each chosen name as the main text (it was smaller than its label), with a plain "Review your ballot" heading instead of an oversized two-line one, and a clearer final-warning note. The receipt page is calmer and clearer: solid teal seal, no rotated stamp repeating the status, more space around the heading, larger notes, and a code box that wraps on phones. Phone ballot and review bars now keep a 16 px side margin.

---

# Staff area

**Overview tab (`StaffPages.tsx`)**
- Turnout and readiness **refresh every 30 seconds while voting is open** (not in a hidden tab), with an "Updated 8:14 AM" note. Before, staff had to reload to watch turnout.
- **Turnout bar** under the four counts, and **time left** beside the closing time ("1 d 3 h left").
- Readiness checks show **"8 of 9 done"** and list what still needs doing first, with the reason underneath.
- The "01 ·", "02 ·" numbering on section labels is gone: the tabs are not a sequence.

**Look (`redesign.css`)**: calmer sidebar with a clear current-tab marker, four-across stat cards without colored edge bars, a green/red checklist, an amber banner when something waits for this administrator's approval, tidier approval and people lists, and tables that scroll sideways on phones instead of being cut off.

Checked in Chromium (1280 px and 390 px) on a page built from the real console markup and styles, because the preview build in `dist-live` is older than the source and shows the old stacked console. Not checked: the live refresh and the new Overview code against a running server (syntax-checked only), and the Set up, Results, Support and Account tabs.

**Support requests tab:** requests load once and the filters answer instantly. Status is now a row of buttons with a count on each (New 3, In review 1, Resolved 12 …), and open requests are listed oldest first so none is left waiting.

**Results tab:** after voting closes, a four-step checklist shows where the committee is: ballots sealed, tally run on the offline machine (with the two commands), each results.json imported (for example "1 of 2 chains imported"), certification requested. The current step is highlighted and the reason certification is blocked is shown in plain words.

Both are syntax-checked and the styling is checked on a page built from the real markup; they have not been run against a live server.

## Starting an election without the terminal (first run)

Before, creating the organization, the election and the first administrators needed terminal commands on the database server, and the site had to be rebuilt with the election's ID. Now:

- **`/staff/start` wizard**: setup key, organization name, two administrators. It shows each administrator's one-time code once, with a print button and a short "what happens next" list. The home page goes there automatically on an empty installation.
- **Safe by design**: it needs `BOOTSTRAP_TOKEN` (set by the installer, 16+ characters), is rate limited, and works exactly once. The database function (`admin.first_run`, migration `0022`) refuses as soon as any organization exists, takes a lock so two browsers cannot both win, rejects fewer than two administrators and duplicate usernames, and writes the audit entry. The web server still cannot create accounts any other way.
- **No rebuild**: the site asks `GET /api/site` at start for its election, so `VITE_ELECTION_ID` is optional (still honoured if set).
- Tests: `db/tests/first_run.sql` (passes on Postgres 16), `server/firstrun.test.mjs`, and the HTTP handler was driven against a real database with a fake request layer (wrong key, one admin, bad username, success, second run refused). The page was rendered in Chromium (1100 px and 390 px) against a fake API.

Not checked: the real Express server and a full `vite build` (no network here), and TSX type-checking (no React types installed).

## Guided setup (Setup tab)

The five setup forms used to sit under a plain tick list. The top of the tab is now a guided checklist:
- a progress bar ("2 of 5 steps done") and one row per step with a plain status line (for example "4 positions, 11 candidates", "12 students without a code", "The signing key is missing");
- the first unfinished step is highlighted with a **Do this next** button; every row has Open or Review, which scrolls to that step's form and moves keyboard focus there (smooth scrolling is skipped when the person prefers reduced motion);
- once the election is locked the same list stays as a read-only summary.

Checked in Chromium (1000 px and 390 px) on a page built from the same markup and styles; the logic is syntax-checked only (no React types here), and it has not been run against a live server.

## Guides
- `docs/INSTALL.md`: one-page install for the IT office (key ceremony first, database, settings table, build, hand-over, checks before election day). It also tells the installer to change the password of the database account `app_api`, which the migrations create as `devpass` for development.
- `docs/COMMITTEE_GUIDE.md`: for the Electoral Committee: who does what, the steps from setup to certification, and the decisions the system leaves to the committee.

## Database password
The migration used to create the API's database account `app_api` with the password `devpass`. It is now created with no password, so it cannot be used until the installer sets one (see `docs/INSTALL.md`). The development and test scripts set a throw-away password themselves. Checked: all 22 migrations apply to a fresh cluster, the account starts with no password, and the first-run and housekeeping SQL tests pass. The shell test suites that start the API were not run (no network, so no Node dependencies).

## Counting in a browser
`packages/count` adds a single offline page for the key ceremony, the count and checking a results file, see `docs/COUNT_DESIGN.md`. It uses the same file formats as `ev`.
- Checked here: the counting and chain code with stand-in cryptography (8 tests), and the page in Chromium end to end (make and save the eight key files, refuse a tampered ballots file, ignore a repeated share, count, save, verify, reject a forged results file, count a second chain after the first).
- Not checked here: the real libsodium and Shamir libraries (not installed) and the build. `node packages/count/crosscheck.mjs` checks them against `ev`; run it, and compare the SHA-256 printed by `node build.mjs` between two people, before using this for a real election.

## Returning students and data deletion
- **Same account for later elections** (migration `0023_members.sql`): the system remembers each student per organization (password hash, course, year, section, email, graduation year) in `org.members`, written automatically whenever an account is created or its password changes. When a later election's roll is imported, returning students get an account for it at once with their existing password and need no voucher (they get a used placeholder voucher, so the setup checklist and voucher list work unchanged). The roll stays the truth for their course, year and section, and clearing a roll still works.
- **Deletion:** the roll's optional `graduationYear` column drives it. Owner-only terminal commands `purge-members` (dry run by default) and `erase-student` remove accounts, emails, attributes, sessions, reset and claim tokens, queued emails and the Student ID on support requests, and rename the old voter rows to `erased-…`, keeping a nameless participation row so turnout and the hash chain still add up. The web API can neither read `org.members` nor call the erase functions.
- Also: roll hint and warnings in the Setup tab (missing graduation year, number carried over), a privacy-page section on what is kept and for how long, and a correction: registration already asked for course, year and section and checks them against the roll.
- Checked: `db/tests/members.sql` (carry-forward, password reset, clear roll, dry run, erase, nameless turnout, privileges) and the existing SQL suites on Postgres 16, with and without the new migration. Not checked: the staff API route and Setup tab against a live server, and the `staff-admin.mjs` commands (no `pg` package here).

## Turnout views and voter lookup (Overview)
- **No live results**, on purpose: ballots are encrypted to a key that only exists as shares, and showing counts early would need the key online and would influence the vote. Only participation is shown.
- **Votes per hour**: a bar chart (online and lab) from the first hour of voting to now, with empty hours drawn so gaps are visible, a text summary for screen readers and a table version.
- **Turnout by course, year and section**: lowest turnout first, so a reminder goes where it helps. Small groups are not hidden, because the lookup below already shows individuals to administrators.
- **Has this Student ID voted?**: exact full ID only, answers on the roll / registered / voted and never the ballot, limited to 120 searches per 10 minutes per administrator, and every search is written to the Activity log (who asked, which ID). Administrators only (the console is administrator-only).
- Database: migration `0024_turnout_details.sql`, test `db/tests/turnout_details.sql` (groups, hours, all four lookup answers, logging, bad IDs, another organization's staff refused, privileges). `tests/turnout.test.ts` covers the chart's hour filling. The panels were rendered in Chromium (desktop and phone) against a fake API.
- Not checked: the two new API routes and the Overview against a live server (no Node dependencies here), and TSX type-checking.
