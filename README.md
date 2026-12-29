# Tiny Tally

A quick, private baby log for feeds, pumping, diapers and weight, with trends for each. It is a web app that you add to
your phone's home screen. It works offline, and entries stay on the phone.

## Run locally

    python3 -m http.server 8765 --bind 127.0.0.1

Open http://localhost:8765 for the app, or http://localhost:8765/tests.html for the tests.
On a Mac, `tests/run.sh` runs those tests plus a scripted walkthrough of the app.
There is nothing to build or install. Phones need HTTPS for offline use, so test on a phone
after deploying.

## Deploy to Cloudflare

The live app is at https://tiny-tally.shandypd.workers.dev. Cloudflare serves this folder as it is.
`wrangler.jsonc` names the site and `.assetsignore` lists what is not published.

1. In Cloudflare, open Workers & Pages and create an application from this repository.
2. Choose `main` as the production branch and leave the build command empty.
3. Leave Web Analytics off. Each push to `main` then updates the live app.

Entries are tied to the address. Export a backup before renaming or moving the site.

The old address, https://shandypd.github.io/tiny-tally/, shows how to move a log and closes on
12 January 2027. Do not replace it with a redirect: that could cut people off from their logs.

**Every release:** change `VERSION` in `sw.js` and `APP_VERSION` in `js/app.js` to the same new
number, otherwise phones keep the old files. `tests.html` checks that they match. The app looks
for updates when it is opened or returned to, then shows "Update ready" on Home. Without a tap
on Reload, the new version is used from the next launch.

## Install on the phone

- **iPhone:** in Safari, tap Share, then Add to Home Screen.
- **Android:** in Chrome, open the menu, then tap Add to Home screen or Install app.

Install before logging: entries made in the browser may not carry over.

## Backups

Deleting the app or clearing browser data deletes the log. Use Settings > Export backup
regularly and keep the file somewhere else. Importing merges: the newer copy of each entry
wins, and importing twice does not create duplicates. Entries deleted since a backup was made
come back when it is imported. Backup files contain the baby's data, so do not commit them.
