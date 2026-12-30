#!/bin/sh
# Starts one worker in a new herdr pane. Run by the lead, inside herdr.
# usage: start-worker.sh <name> <worktree> <anchor-pane> <right|down> [ratio] [model]
# name: reviewer (Antigravity), heldout-evaluator (OpenCode), anything else (Claude)
set -eu
name=$1; tree=$2; anchor=$3; dir=$4; ratio=${5:-0.5}; model=${6:-opus}
cfg=C:/hacksmart/stationchalu/.team/config
set -- --env GEMINI_API_KEY= --env ELEVENLABS_API_KEY= --env OPENCODE_DISABLE_CLAUDE_CODE=1
case $name in
  reviewer) set -- "$@" --env GIT_CONFIG_COUNT=1 --env GIT_CONFIG_KEY_0=remote.origin.pushurl --env GIT_CONFIG_VALUE_0=push-disabled-for-reviewer ;;
  heldout-evaluator) set -- "$@" --env "OPENCODE_CONFIG=$cfg/opencode-evaluator.json" ;;
esac
pane=$(herdr pane split "$anchor" --direction "$dir" --ratio "$ratio" --cwd "$tree" --no-focus "$@" |
  python -c "import json,sys; sys.stdout.write(json.load(sys.stdin)['result']['pane']['pane_id'])")
case $name in
  reviewer) herdr agent start "$name" --kind agy --pane "$pane" --timeout 60000 -- --model gemini-4-hydrogen-high --mode auto --settings "$cfg/agy-reviewer.json" --add-dir C:/hacksmart/stationchalu/.team/runs ;;
  heldout-evaluator) herdr agent start "$name" --kind opencode --pane "$pane" --timeout 60000 -- --standalone --auto ;;
  *) herdr agent start "$name" --kind claude --pane "$pane" --timeout 60000 -- --model "$model" --permission-mode auto --strict-mcp-config --settings "$cfg/claude-worker.json" --name "$name" ;;
esac >/dev/null
echo "$name $pane"
