# Tiny Tally

A baby log used one-handed by tired parents. Installable web app (PWA) in plain HTML, CSS and
JavaScript, hosted on GitHub Pages at https://shandypd.github.io/tiny-tally/. `main` is the live site.

## Product rules

- Diapers take one tap; bottles and pumping take two. Do not add taps to everyday logging.
- Save at once as "now" and offer Undo and Edit. No confirmation dialogs.
- All Home buttons fit without scrolling, including on a 375x647 screen. Reminders are a chip in the
  Home header and must not move anything.
- Trends average full days only, skip days with nothing logged, and never guess a cause.
- Metric units only (ml, kg).
- Pumping is not a feed. It must not affect "Last feed", feed counts or the next nursing side.
- Bottles default to breast milk. Older bottles have no `milk` field: never guess one.

## Where things are

- `js/logic.js`: pure functions (totals, validation, import merge). `js/db.js`: IndexedDB.
  `js/backup.js`: export and import files. `js/app.js`: views, sheets, navigation and events.
  `js/trends.js`: trend calculations (pure). `js/trends-view.js`: Trends screens. `js/icons.js`.
  `js/theme.js`: light and dark. The dark colours appear twice in `styles.css`; keep them alike.
- `sw.js`: offline files and updates. `tests.html`: unit tests. `tests/`: scripted walkthrough.
- One store, `events`. Every entry has `id, type, start, end, updatedAt` (times in ms), plus:
  bottle `amountMl, milk?`; pump `amountMl, side B|L|R`; nursing `side L|R` (`end: null` while
  running, one at a time); diaper `wet, dirty`; weight `grams`.

## Technical rules

- No framework, dependencies, build step or Node. Log data never leaves the phone, except when
  the user exports a backup.
- No `vh` or `dvh` in CSS; use percentages. After a reload, installed apps in Android Chrome can
  report them too tall, which hides the bottom bar.
- Use relative paths only; the site lives under `/tiny-tally/`.
- Every change must be backward compatible: updating must not break an installed app. Say in the
  plan what a change means for stored entries, backup files and updating.
- People have real logs on their phones. Existing entries and old backup files must keep working.
  Avoid changing the database or backup format; if unavoidable, migrate and test with old data.
- New entry types or fields need `validate()` and `cleanEvent()` in `js/logic.js`. Views insert
  entry data as HTML, so anything imported must pass through `cleanEvent()` first.
- The repository is public: never commit backups or personal details. Keep this file generic too,
  with nothing about a particular user, their family or their devices.

## Releasing

1. Set `VERSION` in `sw.js` and `APP_VERSION` in `js/app.js` to the same new number. Add any new
   app file to `FILES` in `sw.js`. Skip this when no app file changed.
2. Run `tests/run.sh` (macOS, needs the Xcode command line tools). Pass a folder to save
   screenshots, and look at them after visual changes. Add checks for new behaviour. It also
   updates the released app to the new one with entries in it (`git fetch` first).
3. To let the user review locally, serve the folder on a port not used before. A port seen earlier
   may show old files, because the service worker caches them until `VERSION` changes.
4. Ask the user before committing or pushing: pushing to `main` updates the live app. If the
   change affects stored entries, remind them to export a backup first.
5. After pushing, confirm that the live files match (Pages can take a minute or more):
   `curl -s https://shandypd.github.io/tiny-tally/sw.js | grep VERSION`

The tests do not cover the share sheet, installing to a home screen, or Chrome. Say so, and ask
the user to check those on a phone when a change touches them.

## Decisions and ideas

- One logging phone, no sync or accounts. Two phones sharing a log would need a small server.
- No built-in Google Drive backup: without a server, sign-in lasts about an hour. The share sheet
  already reaches Drive and iCloud.
- Ideas, not agreed yet: daily backup reminder, optional backup password, pumping timer,
  milk stash balance, sleep tracking, growth percentiles.
