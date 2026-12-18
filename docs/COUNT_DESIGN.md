# Counting the votes in a browser: design

## The problem
The command-line tool `ev` makes the election keys, counts the votes and signs the results. That needs a technical person at the keyboard. The committee should be able to do it themselves, without giving up the property that makes the count trustworthy: **nobody has to trust the web server**.

## What is trusted, and what is not
- Ballots are encrypted in the voter's request to the election's public key. The matching private key never exists on the server. It exists only as five Shamir shares; any three rebuild it.
- The server could lie about the ballots it stores, so the stored ballots form a hash chain. Anyone can re-check the chain; a changed, removed, added or reordered ballot breaks it.
- The count is signed with a key only the committee chair holds, so a results file can be checked by anyone with `signing.pub`.

## Why a separate page, not part of the staff console
If the count ran inside the live site, the server (or anyone who took it over) could serve JavaScript that copies the key shares as they are typed in. So the count page is **one self-contained file** (`packages/count/dist/count.html`) that:
- is built from this repository and has no network access at all (its Content-Security-Policy forbids connections, and it contains no links to other files);
- is copied to an **offline computer** and opened from disk;
- prints a SHA-256 when built, so two people who build it independently can compare the result, and so a copy can be checked before use;
- shows a warning while the computer is online.

## What it does (same as the command line, same file formats)
1. **Make keys:** election key pair, signing key pair, five shares. Saves `election.pub`, `signing.pub`, `signing.key`, `share-1..5.txt`.
2. **Count:** load the sealed-ballots file (made by IT with `ev export-ballots`, on a machine with database access; the server never exports the ballots), check the chain, add three different shares and the signing key, count. It writes the same `results.json` that `ev tally` writes. Shares and signing key are cleared from the page afterwards.
3. **Check results:** verify a `results.json` against `signing.pub`.

The counting code (`packages/count/core.mjs`) takes its cryptography as an argument. The page passes real libsodium and Shamir secret sharing, the same libraries and versions as `ev`.

## What stays with IT
Exporting the ballots from the database, and registering the public keys and importing `results.json` (both are buttons in the staff console already).

## Checks
- `node --test packages/count/core.test.mjs`: the counting, the chain check, the file formats and every refusal message, with stand-in cryptography (runs anywhere).
- `node packages/count/crosscheck.mjs`: with the real libraries, proves the page's code and `ev` agree: keys made by one work in the other, counts and chain tip are equal, each accepts the other's signed results, and both refuse a tampered ballot and another election's shares. **Run this before the first real election.**

## Limits
- Candidates appear by ID in the page; the staff console shows names after `results.json` is imported.
- A browser holds the private key in memory while counting. Use a computer that is offline, not shared, and restarted afterwards.
- This does not remove the need for three honest key holders; it only removes the terminal.
