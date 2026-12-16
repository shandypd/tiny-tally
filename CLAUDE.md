# Tiny Tally

A baby log used one-handed by tired parents. Installable web app (PWA) in plain HTML, CSS and
JavaScript, hosted on GitHub Pages at https://shandypd.github.io/tiny-tally/. `main` is the live site.

## Product rules

- Diapers take one tap; bottles and pumping take two. Do not add taps to everyday logging.
- Save at once as "now" and offer Undo and Edit. No confirmation dialogs.
- All Home buttons fit without scrolling, including on a 375x647 screen with a notice showing.
- Metric units only (ml, kg).
- Pumping is not a feed. It must not affect "Last feed", feed counts or the next nursing side.
- Bottles default to breast milk. Older bottles have no `milk` field: never guess one.

## Technical rules

- No framework, dependencies, build step or Node. Log data never leaves the phone, except when
  the user exports a backup.
- Use relative paths only; the site lives under `/tiny-tally/`.
- People have real logs on their phones. Existing entries and old backup files must keep working.
  Avoid changing the database or backup format; if unavoidable, migrate and test with old data.
- New entry types or fields need `validate()` and `cleanEvent()` in `js/logic.js`. Views insert
  entry data as HTML, so anything imported must pass through `cleanEvent()` first.
- The repository is public: never commit backups or personal details.

## Releasing

1. Set `VERSION` in `sw.js` and `APP_VERSION` in `js/app.js` to the same new number. Add any new
   app file to `FILES` in `sw.js`. Skip this when no app file changed.
2. Run `tests/run.sh` (macOS, needs the Xcode command line tools). Pass a folder to save
   screenshots, and look at them after visual changes. Add checks for new behaviour.
3. Ask the user before committing or pushing: pushing to `main` updates the live app. If the
   change affects stored entries, remind them to export a backup first.
4. After pushing, confirm that the live files match.

The tests do not cover the share sheet, installing to a home screen, or Chrome. Say so, and ask
the user to check those on a phone when a change touches them.
