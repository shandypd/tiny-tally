# Tiny Tally

A quick, private baby log for feeds, diapers and weight. It is a web app that you add to
your phone's home screen. It works offline, and entries stay on the phone.

## Run locally

    python3 -m http.server 8765 --bind 127.0.0.1

Open http://localhost:8765 for the app, or http://localhost:8765/tests.html for the tests.
There is nothing to build or install. Phones need HTTPS for offline use, so test on a phone
after deploying.

## Deploy to GitHub Pages

1. Create a GitHub repository named `tiny-tally`. With a free account it must be public.
   It holds only code, never log entries.
2. Push the `main` branch.
3. In the repository, open Settings > Pages, choose "Deploy from a branch", then `main` and `/ (root)`.
4. Open `https://<username>.github.io/tiny-tally/` on the phone.

Entries are tied to that address. Export a backup before renaming or moving the site.

**Every release:** change `VERSION` in `sw.js`, otherwise phones keep the old files. An update
is downloaded on one launch and used from the next.

## Install on the phone

- **iPhone:** in Safari, tap Share, then Add to Home Screen.
- **Android:** in Chrome, open the menu, then tap Add to Home screen or Install app.

Install before logging: entries made in the browser may not carry over.

## Backups

Deleting the app or clearing browser data deletes the log. Use Settings > Export backup
regularly and keep the file somewhere else. Importing merges: the newer copy of each entry
wins, and importing twice does not create duplicates. Entries deleted since a backup was made
come back when it is imported. Backup files contain the baby's data, so do not commit them.
