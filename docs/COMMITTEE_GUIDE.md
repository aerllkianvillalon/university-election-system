# Electoral Committee guide

This is for the people who run the election. You work in the browser at `/staff`; nobody needs a technical background except for the vote count (step 6), which needs three key holders and one helper from IT.

## Who does what
| Role | People | What they do |
| --- | --- | --- |
| Administrators | 2 or more | Set up the election, request and approve the big actions (lock, open, close, certify) |
| Proctors / observers | optional | See progress and help voters; observers can only look |
| Key holders | 5 | Each keeps one key share. Any 3 together count the votes |
| Committee chair | 1 | Keeps the signing key that signs the final results |

The system makes two people agree before the big actions. One administrator requests, a different one approves. That is deliberate.

## 0. Before anything: make the keys
With the five key holders in the room, open `count.html` on an offline computer and use **Make keys**. Save each file to the right person: one share per key holder, `signing.key` to the chair. Give `election.pub` and `signing.pub` to IT and the administrators. Details are in `docs/INSTALL.md` and `docs/COUNT_DESIGN.md`.

## 1. Start (first day)
1. IT gives the chair the setup key. The chair opens the site, enters it, the organization name and two administrators.
2. Hand each administrator their one-time code in person. Each opens **Staff sign-in → Set up your account**, chooses a password and links an authenticator app. They save their recovery codes somewhere safe.

## 2. Set up the election
Sign in at `/staff` and open **Set up election**. The checklist at the top shows what is left and a **Do this next** button takes you to the right step.
1. **Voting times:** when voting opens and closes.
2. **Positions and candidates:** each position, how many seats, and its candidates (photos optional). You can limit a position to some students, for example one program.
3. **Voter roll:** paste or upload the list of students who may vote. The first line names the columns, for example `studentId,email,program,year,section,graduationYear`. Row errors are shown before anything is saved. Add `graduationYear` (for example `2027`): it is the only way the system learns when to delete a student's data (see “Students and their data” below).
4. **Voucher codes:** create one code per student who has not registered before. Students who registered in an earlier election already have an account, so they get no voucher and just sign in with the password they set. They are shown once, so save the file or print them right away. Give each student their code through your usual secure channel.
5. **Keys:** paste the two public keys (`election.pub` and `signing.pub`) from the key ceremony.

## 3. Lock
When the checklist is complete, request **Lock the election** under **Approvals**. A second administrator approves. After the lock the ballot cannot be changed.

## 4. Open and run
- Request **Open** (second administrator approves). Students register at `/register` with their student ID and voucher, then vote at `/vote`.
- Watch **Overview**: turnout, the countdown and the readiness checks update by themselves.
- Below the turnout numbers, the Overview shows **votes per hour** (when people vote, and whether the lab is busy), **turnout by group** (course, year, section; lowest first, so you can see where a reminder helps) and **Has this student voted?**. Type a full Student ID to see whether that student has voted, and whether they have registered, so you can remind them. It never shows how anyone voted. Each search is recorded in the Activity log with the administrator's name, and the number of searches is limited, so use it for reminders and not for browsing.
- Use **Pause** or **Extend** if something goes wrong. Both need a second administrator.
- Use **Support requests** for students who are stuck. Requests are listed oldest first. For a student who lost access, verify them in person and issue a one-time claim code there.

## 5. Close
Request **Close** (approved by a second administrator). Voting stops and ballots are sealed.

## 6. Count (IT exports the ballots, then three key holders do the rest)
The count is done on a separate offline computer so nobody has to trust the web server. The **Results** tab lists the steps and shows where you are.
1. IT exports the sealed ballots to a file (`ev export-ballots`) and copies it, with the count page `count.html`, to the offline computer.
2. Switch off Wi-Fi and unplug the network cable. Open `count.html` in a browser. On **Count the votes**: load the ballots file (the page checks nothing was altered), let three key holders each add their own share, add the chair's signing key, and press **Count the votes**. Save the `results.json` it makes.
3. An administrator imports `results.json` in the **Results** tab. Anyone can check it later on the page's **Check results** tab with `signing.pub`.
If there is more than one chain of ballots, repeat step 2 for each file.

## 7. Certify and publish
Request **Certify**; a second administrator approves. Only then are the results shown on the public Results page.

## Students and their data
- **Returning students keep their account.** When you import a roll, anyone who registered in an earlier election of your organization is recognised by Student ID, is given an account for the new election with their existing password and needs no voucher. The roll you upload is always the truth for their course, year and section. The import message says how many were carried over.
- **If a student forgets their password,** the normal reset still works and is remembered for later elections.
- **Deletion after graduation.** Once a year, ask IT to run `node server/staff-admin.mjs purge-members --org <slug> --through <last graduated year>` (first without `--apply yes` to see the count, then with it). It deletes the account, email, course, year and section of every student with that graduation year or earlier, in every election. It keeps a nameless record that a vote was cast, so turnout and the sealed ballots still add up. Students with no graduation year on the roll are never deleted automatically.
- **Erasure on request:** `node server/staff-admin.mjs erase-student --org <slug> --student <Student ID>`.
- Decide the retention rule (for example “delete a year after graduation”) and publish it. The privacy page already tells students their data is deleted after they graduate.

## After the election
Keep the audit log, the signed results and the exported ballots. The **Activity log** tab shows who did what, and a check that the log has not been altered.

## Decisions the committee must make before voting
These are not built into the system yet, so write them in your election rules: what happens on a tie or a runoff, how a candidate may withdraw, and when to end an election in an emergency. Also decide who holds the key shares and how they will be stored.

## If something goes wrong
- **An administrator lost their phone and recovery codes:** another administrator re-issues a one-time setup code under **People**.
- **The site is down:** tell IT. Voting can be extended afterwards.
- **A student says they voted but have no receipt:** use **My status** on the site with their receipt, or ask them to check the browser's saved receipt. Do not ask them how they voted.
