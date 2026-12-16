#!/bin/sh
# Runs the unit tests and a scripted walkthrough of the app in WebKit (macOS only).
# Works on a temporary copy, so it never touches the project or a real log.
# Usage: tests/run.sh [folder for screenshots]
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
port=${PORT:-8767}
server=
trap '[ -z "$server" ] || kill "$server" 2>/dev/null || true; rm -rf "$tmp"' EXIT
trap 'exit 1' INT TERM

mkdir "$tmp/site"
(cd "$root" && cp -R index.html tests.html styles.css sw.js manifest.webmanifest js icons "$tmp/site/")
swiftc -o "$tmp/ui" "$root/tests/ui.swift"
python3 -m http.server "$port" --bind 127.0.0.1 -d "$tmp/site" >"$tmp/server.log" 2>&1 &
server=$!
sleep 1
kill -0 "$server" 2>/dev/null || { echo "Port $port is in use. Try PORT=8777 tests/run.sh"; exit 1; }
shots=${1:-}
[ -z "$shots" ] || mkdir -p "$shots"
"$tmp/ui" "http://localhost:$port/" "$tmp/site" "$shots"
