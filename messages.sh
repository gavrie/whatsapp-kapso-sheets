#!/usr/bin/env bash
# messages.sh: watch one person's Worker handle WhatsApp messages, live.
#
# Usage: ./messages.sh [person]    (default: gavrie; from anywhere; Ctrl-C to stop)
#
# Shows one line per event the Worker logs: event, message ID and outcome only,
# never names, numbers or text, e.g.
#   15:21:40  {"event":"whatsapp.message.received","messageId":"wamid…","outcome":"logged"}
# Reconnects by itself if Cloudflare ends the live tail.
# Needs: jq, and `npm install` in this folder (for the project's cf CLI).
set -uo pipefail

PERSON=${1:-gavrie}
export PERSON   # the cf CLI loads cloudflare.config.ts, which needs it
WORKER=kapso-whatsapp-$PERSON
cd "$(dirname "$0")"

command -v jq >/dev/null || { echo "messages: jq is not installed (brew install jq)" >&2; exit 1; }
[ -x node_modules/.bin/cf ] || { echo "messages: run 'npm install' in $(pwd) first" >&2; exit 1; }

trap 'echo; exit 0' INT

# Keep only the Worker's own log lines (type cf-worker), not request summaries.
format='
  (try fromjson catch null) as $e
  | if $e == null then empty
    elif $e["$metadata"].type == "cf-worker" then
      # The Worker logs JSON objects, which arrive already parsed in .source.
      "\($e.timestamp / 1000 | strflocaltime("%H:%M:%S"))  \(if ($e.source | type) == "object" and ($e.source | has("message") | not) then ($e.source | tojson) else $e.source.message end)"
    else empty end'

echo "Watching $WORKER for incoming messages. Ctrl-C to stop."
while true; do
  node_modules/.bin/cf observability tail --worker "$WORKER" 2>/dev/null |
    jq --unbuffered -R -r "$format"
  sleep 2   # the tail ended (Cloudflare closes idle or replaced tails); reconnect
done
