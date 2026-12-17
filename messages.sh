#!/usr/bin/env bash
# messages.sh: watch WhatsApp messages arriving at the Kapso webhook Worker, live.
#
# Usage: ./messages.sh        (from anywhere; Ctrl-C to stop)
#
# Shows one line per event the Worker logs, e.g.
#   15:21:40  📩 9725XXXXXXXX: hi there
# Reconnects by itself if Cloudflare ends the live tail.
# Needs: jq, and `npm install` in this folder (for the project's cf CLI).
set -uo pipefail

WORKER=kapso-whatsapp-webhook
cd "$(dirname "$0")"

command -v jq >/dev/null || { echo "messages: jq is not installed (brew install jq)" >&2; exit 1; }
[ -x node_modules/.bin/cf ] || { echo "messages: run 'npm install' in $(pwd) first" >&2; exit 1; }

trap 'echo; exit 0' INT

# Keep only the Worker's own log lines (type cf-worker), not request summaries.
format='
  (try fromjson catch null) as $e
  | if $e == null then empty
    elif $e["$metadata"].type == "cf-worker" then
      "\($e.timestamp / 1000 | strflocaltime("%H:%M:%S"))  \($e.source.message)"
    else empty end'

echo "Watching $WORKER for incoming messages. Ctrl-C to stop."
while true; do
  node_modules/.bin/cf observability tail --worker "$WORKER" 2>/dev/null |
    jq --unbuffered -R -r "$format"
  sleep 2   # the tail ended (Cloudflare closes idle or replaced tails); reconnect
done
