# haileshavers.com

Jekyll site on GitHub Pages. **Anything merged to `master` is live within a minute.** There is no staging site, so these rules keep the live site from breaking.

## Release process (every change)

1. **Branch.** Never commit to `master`. Use `feat/<name>` or `fix/<name>`.
2. **Big or risky change? Build it in a new folder.** Example: `/workout-v2/` next to `/workout/`. The live page stays untouched until the new one has a week of clean use. Then switch over and keep the old one at `/<name>-old/`.
3. **Write a test with every feature.** Tool tests live in `test/<tool>.test.mjs` (Node + Playwright). Site tests live in `test/test_site.rb`.
4. **Run tests locally**, then open a PR. CI (`.github/workflows/test.yml`) builds the site and runs every test on each PR. Do not merge a red PR.
5. **Check at phone size.** Screenshot at 390x844 before opening the PR.
6. **Merge, then check the live URL on the phone.** If anything looks wrong, revert the PR (`git revert -m 1 <merge sha>`) instead of patching live.
7. **Update the Trello card** on the Web Properties Project Board (haileshavers.com list): IN PROGRESS while building, IN REVIEW when the PR is open, READY TO LAUNCH after merge.

## Data rules (tools that store data in the browser)

- Each version of a tool uses its **own storage key**. A new version may **read** an old key to import data, and must **never write** to it.
- Changing the shape of stored data needs a migration and a test for it.
- Every tool that stores data has **Download backup** and **Restore backup**. Destructive actions (reset, restore) save the previous state first so they can be undone.
- Before any switch-over, download a backup from the phone.
- iPhone Safari can clear storage for sites not opened in 7 days. Home screen web apps are safer. Real sync (Supabase) is the long-term fix.

## Running tests

```
npm install            # once
npx playwright install chromium   # once
npm test               # tool tests
bundle exec jekyll build && ruby -Itest test/test_site.rb   # site tests
```

## Tools on this site

| Path | What | Storage key |
|---|---|---|
| `/workout/` | 4 Week Program timer (live, frozen) | `wprog-v3` |
| `/workout-v2/` | Next version: Upper/Lower daily, reps per set, monthly consistency, offline, swaps, backups | `workout-v2-data` (reads `wprog-v3` once) |
| `/rally/` | Little Lion Rally game | |
| `/photo-layout/` | Photo layout maker | |

Hard rules for tool pages: one `index.html` per folder (plus its own `sw.js`, manifest and icons if it works offline), no build step, no front matter (Jekyll copies them as is), phone first, tap targets 48px or larger.
