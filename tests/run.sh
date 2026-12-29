#!/bin/sh
# Runs the unit tests and a scripted walkthrough of the app in WebKit (macOS only).
# Then updates the released app (origin/main, or BASE) to this one and checks the log survives.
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
# Like the live host, redirects index.html to the folder.
cat >"$tmp/server.py" <<'EOF'
import functools, http.server, sys
class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split('?')[0] != '/index.html':
            return super().do_GET()
        self.send_response(307)
        self.send_header('Location', '/')
        self.send_header('Content-Length', '0')
        self.end_headers()
handler = functools.partial(Handler, directory=sys.argv[2])
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), handler).serve_forever()
EOF
python3 "$tmp/server.py" "$port" "$tmp/site" >"$tmp/server.log" 2>&1 &
server=$!
sleep 1
kill -0 "$server" 2>/dev/null || { echo "Port $port is in use. Try PORT=8777 tests/run.sh"; exit 1; }
base=${BASE:-origin/main}
(cd "$root" && git rev-parse --quiet --verify "$base^{commit}" >/dev/null) ||
  { echo "No $base to update from. Run git fetch, or set BASE."; exit 1; }
shots=${1:-}
[ -z "$shots" ] || mkdir -p "$shots"
status=0
"$tmp/ui" "http://localhost:$port/" "$tmp/site" "$shots" || status=1

app="index.html styles.css sw.js manifest.webmanifest js icons"
if (cd "$root" && git diff --quiet "$base" -- $app); then
  echo "Update check skipped: the app is the same as $base"
else
  echo "Update from $base:"
  mkdir "$tmp/next"
  (cd "$root" && cp -R $app "$tmp/next/")
  rm -rf "$tmp/site"; mkdir "$tmp/site"
  (cd "$root" && git archive "$base" -- $app) | tar -x -C "$tmp/site"
  "$tmp/ui" "http://localhost:$port/" "$tmp/site" "" "$tmp/next" || status=1
fi
exit $status
