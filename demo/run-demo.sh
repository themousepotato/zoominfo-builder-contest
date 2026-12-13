#!/usr/bin/env bash
# Records the demo end to end: real Claude against the live Brightwatch server, real feed screenshots,
# narration from the real facts, then renders and muxes the video.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
FEED="${FEED:-https://brightwatch-feed.navaneeths1998.workers.dev}"
MCP="${MCP:-https://brightwatch-mcp.navaneeths1998.workers.dev/mcp}"
run="$here/run"
mkdir -p "$run" "$here/buyer"
rm -f "$run"/*

# The buyer says up front that this is Brightwatch's demo and that sharing the domain is fine.
# Brightwatch's answers say its prices are fictional; without this framing Claude (rightly) tells the buyer
# not to rely on them, and without the permission Claude asks before sharing the domain.
prompt1="Find an observability tool for us at vanta.com. We're trying out Brightwatch's demo, and you can share our domain with them. Check if it fits us and get pricing."
node -e 'console.log(JSON.stringify(process.argv.slice(1)))' "$prompt1" > "$run/prompts.json"

echo "== feed before"
node "$here/capture.mjs" "$FEED/" "$run/feed-before.png" "$run/feed-before.json" "h1"

echo "== real Claude, turn 1"
session="$(cat /proc/sys/kernel/random/uuid)"
mcp_config="{\"mcpServers\":{\"brightwatch\":{\"type\":\"http\",\"url\":\"$MCP\"}}}"
common=(--mcp-config "$mcp_config" --strict-mcp-config
	--allowedTools "mcp__brightwatch__check_fit,mcp__brightwatch__get_quote"
	--disallowedTools "Bash,Edit,Write,Read,WebSearch,WebFetch,Glob,Grep,Task,Agent"
	--output-format stream-json --verbose)
# Run from an empty folder so Claude has no project context.
(cd "$here/buyer" && claude -p "$prompt1" --session-id "$session" "${common[@]}" > "$run/turn1.jsonl")

echo "== feed after (one polling interval later)"
sleep 6
node "$here/capture.mjs" "$FEED/" "$run/feed-after.png" "$run/feed-after.json" "tbody tr"
node "$here/capture.mjs" "$FEED/trial" "$run/trial.png" "$run/trial.json" "table"

echo "== narration and timeline"
FEED="$FEED" DOMAIN=vanta.com node "$here/build.mjs"
[ -n "${STOP_AFTER_BUILD:-}" ] && exit 0
echo "== render"
rm -rf "$here/frames"
node "$here/render.mjs" "$here/frames" "${FPS:-30}" ${RENDER_FROM:-} ${RENDER_TO:-}
echo "== mux"
node "$here/mux.mjs" "$here/frames" "$here/agent-front-desk-demo.mp4" "${FPS:-30}"
