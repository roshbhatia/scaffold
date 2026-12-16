{ runCommand, tlaplus }:
runCommand "codemode-workflow-model" { nativeBuildInputs = [ tlaplus ]; } ''
  cp -R ${./.} model
  chmod -R u+w model
  cd model
  mkdir -p "$out"
  tlc -workers 2 -config AgentRun.cfg AgentRun.tla > "$out/safety.log"
  # Both diagnostic models must produce the specified counterexample.
  counterexample() {
    config=$1
    invariant=$2
    status=0
    tlc -workers 2 -config "$config.cfg" Diagnostics.tla > "$out/$config.log" 2>&1 || status=$?
    if [ "$status" -ne 12 ] || ! grep -Fq "Invariant $invariant is violated" "$out/$config.log"; then
      cat "$out/$config.log" >&2
      exit 1
    fi
  }
  counterexample UnsafeRetry OneLiveAttempt
  counterexample Reachability NoRecoveredMixedRun
''
