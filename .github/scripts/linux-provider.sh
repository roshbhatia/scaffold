#!/usr/bin/env bash
set -euo pipefail

dir=$(mktemp -d "$RUNNER_TEMP/package-info.XXXXXXXX")
profile="$RUNNER_TEMP/providers"
export PATH="$profile/bin:$PATH"
export ASK_PROVIDER_PATH="$profile/share/ask/providers"
export XDG_CONFIG_HOME="$dir/config" XDG_DATA_HOME="$dir/data" XDG_STATE_HOME="$dir/state"
model=opencode/mimo-v2.6-flash-free
target="ci-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
worker=
server=

cleanup() {
  if [[ -n "$worker" ]]; then kill "$worker" 2>/dev/null || true; fi
  if [[ -n "$server" ]]; then kill "$server" 2>/dev/null || true; fi
  opencode service stop >/dev/null 2>&1 || true
}
trap cleanup EXIT

ask provider validate opencode --json | jq -e 'length == 1 and all(.[0].checks[]; .status == "ok")'
opencode --version
opencode service start

if [[ "$CI_RUNNER" == ubuntu-24.04 ]]; then
  export TEMPORAL_ADDRESS=127.0.0.1:7233
  temporal server start-dev --headless --ip 127.0.0.1 --port 7233 >"$dir/temporal.log" 2>&1 &
  server=$!
else
  : "${TEMPORAL_ADDRESS:?Set the operator Temporal address on the scaffold-linux runner}"
fi
for _ in {1..20}; do
  if temporal operator cluster health --address "$TEMPORAL_ADDRESS" >/dev/null 2>&1; then break; fi
  sleep 1
done
temporal operator cluster health --address "$TEMPORAL_ADDRESS"

npm ci --no-audit --no-fund
npm run build
fixture="$dir/fixture"
git init -q "$fixture"
jq -n --arg name "scaffold-$target" --arg version "1.0.$GITHUB_RUN_ATTEMPT" '{name:$name,version:$version}' > "$fixture/package.json"
git -C "$fixture" add package.json
git -C "$fixture" -c user.name=CI -c user.email=ci@example.invalid commit -qm fixture
revision=$(git -C "$fixture" rev-parse HEAD)
jq -n --arg revision "$revision" '{repo:"example",revision:$revision}' > "$dir/input.json"
jq -n --arg target "$target" --arg state "$dir/worker-state" --arg repo "$fixture" --arg model "$model" \
  '{target:$target,state:$state,repositories:{example:$repo},harnesses:["strands"],strandsAsk:{provider:"opencode",model:$model}}' > "$dir/worker.json"

cli=(node dist/cli.js)
bundle="$dir/package-info.bundle.json"
"${cli[@]}" build examples/package-info.ts "$bundle"
"${cli[@]}" worker "$bundle" --config "$dir/worker.json" > "$dir/worker.log" 2>&1 &
worker=$!
id="scaffold-$target"
run=$("${cli[@]}" run "$bundle" --target "$target" --input "$dir/input.json" --id "$id" | jq -er .runId)
echo "Workflow $id, run $run, model $model"
if ! timeout 240 "${cli[@]}" result "$id" --run "$run" > "$dir/result.json"; then
  "${cli[@]}" inspect "$id" --run "$run"
  tail -60 "$dir/worker.log" >&2
  temporal workflow terminate --address "$TEMPORAL_ADDRESS" --workflow-id "$id" --run-id "$run" --reason 'CI result check timed out' || true
  exit 1
fi
jq -e --slurpfile expected "$fixture/package.json" '. == $expected[0]' "$dir/result.json"
cat "$dir/result.json"
"${cli[@]}" inspect "$id" --run "$run" | jq -e --arg target "$target" \
  'select(.status == "COMPLETED" and [.steps[] | [.id,.phase,.attempt,.target]] == [["read-package","done",1,$target]])'
