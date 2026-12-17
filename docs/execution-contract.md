# Execution contract

An author submits a TypeScript workflow and a default target. Each named step calls a coding harness or executes an argument vector. A step may override its target. Temporal records scheduling decisions and validated step outputs. A target runs the process and owns its native session and checkout.

## Authoring

```ts
export default workflow("review", ReviewInput, async (run, input) => {
  const workspace = { repo: input.repo, revision: input.commit };
  const [changes, callers] = await Promise.all([
    run.agent("changes", {
      harness: "claude", skill: "review-change-groups", workspace,
      prompt: "Review this commit relative to its first parent.", output: Findings,
    }),
    run.agent("callers", {
      harness: "opencode", skill: "review-call-graph", workspace,
      target: input.secondTarget,
      prompt: "Trace callers affected by this commit.", output: Findings,
    }),
  ]);
  return run.agent("summary", {
    harness: "claude", workspace, input: { changes, callers },
    prompt: "Return findings that warrant the author's attention.", output: Findings,
  });
});
```

`ReviewInput` and `Findings` are schemas supplied by the workflow author. Workflow inputs must pass validation before submission and each worker result must pass validation before it enters downstream steps. Each named step has one logical identity per run. A loop supplies a distinct stable ID per item. The worker executes provider SDK calls and I/O in Activities. Workflow code can branch on recorded data and fan out with ordinary TypeScript promises.

`run.exec(id, { workspace, target?, argv })` returns an exit code and references to stdout and stderr. A command exit is observed data. A transport failure requires reconciliation before the caller can know the process outcome.

`run.json(id, { argv, output, field?, workspace?, agentRef? })` requires a successful command and validates its JSON value against the workflow schema. Stdout is limited to 1 MiB and the recorded value to 256 KiB. A top-level field selection happens on the worker before Temporal receives the result. A command without a workspace runs in its own empty worker directory. An optional `agentRef` is an opaque session reference. On request the operator’s CLI passes it as one argument to `scaffold-open-session` on PATH. Set `SCAFFOLD_SESSION_OPENER` to select another executable. The workflow can run and its result can be inspected without an opener.

## Placement

The default target names the run's home and default compute location. Each run records the bundle digest, dependency lock digest, target bindings, and input revision. Workers that accept this run must have its exact bundle and compatible dependencies. A named target binds a provider and connection settings. An SSH-accessible machine and a Docker engine on that machine can expose separate targets. Future VM and Kubernetes adapters use this same boundary.

A run records its repository aliases and full commit IDs independently of its workflow input. `run.repositories` exposes the pins. For a single path, the CLI retains the alias `example`. With multiple plain paths it uses each checkout’s directory name. An explicit `NAME=PATH` sets a stable alias. Without an input file, the CLI supplies `{}` or, for workflows accepting the existing workspace input, the sole pin (or the pin named `example`). A separately placed worker maps each alias it uses to its own local path in `repositories`.

A step with `workspace` starts at the pinned checkout root. With `workspaces`, the step starts in a private parent containing a directory for each selected alias. With both options omitted, the directory starts empty. `inWorktree` requires one explicit `workspace`. A workspace names a repository and full commit ID. The worker verifies the materialized revision. A one-off workflow's own source is bundled separately from the repository it inspects. When work modifies the checkout, remote consumers require an explicit patch, artifact, or snapshot. Plain filesystem paths are local to their owning target.

The built-in branch review pins the patch and reviewer to a Git snapshot of the invoking worktree. Its optional repository command uses `inWorktree: true` to run in the bound checkout at the requested HEAD, with its installed dependencies. That command sees live files and has the same write access as a command launched there by the user.

## Recovery

| Observation | Next action |
| --- | --- |
| Submission confirmed, handle known | Observe that handle on the original target. |
| Submission outcome unknown | Look up the original attempt. Resume observation on positive identification. Otherwise keep the step unknown. |
| Process succeeded with valid output | Record the result and allow dependent steps to run. |
| Process failed, or result failed validation | Retain evidence. A requested retry of eligible work starts a new attempt for that step. |
| Workflow worker restarted | Replay history against the pinned bundle, recover completed results, and resume outstanding work. |
| Operator requested offline replay | Validate history without issuing provider calls. A new prompt starts a new execution. |

Requests to retry identify the failed step and attempt number. Repeated requests for that same attempt can advance the generation once. A target acceptance followed by a lost acknowledgement can leave a billable process running. Reissuing its launch without identifying the first process can start two agents. The adapter submits once per attempt and keeps observation separate from submission. Local and remote adapters must retain terminal evidence after the submitting connection closes. The TLA+ model covers the observable state transitions. [Verification](../verification/README.md)

## Control plane

Submission returns Temporal Workflow and Run IDs. Inspection must expose the step ID, attempt, resolved target, observed revision, phase, result or error, and any provider execution and harness session references. Large logs and transcripts belong in retained artifacts. A local dev server started with `temporal server start-dev --db-filename <path>` can persist across process restarts. For the local control plane, the operator runs the CLI service on their machine and the Namespace worker connects through a loopback SSH reverse tunnel. Scheduling resumes when the machine, service and worker are available again. Workers can also connect to a separately operated Temporal namespace. Temporal server availability and target availability are independent. A disconnected target can keep running its accepted process while scheduling or observation is paused.

## Qualification

| Scenario | Required observation |
| --- | --- |
| Two local reviews and summary | Every step attests to the local target and input revision. The summary consumes both validated outputs. |
| Same workflow on Namespace | Only the default target changes. The same bundle runs on the named box. A new CLI process can inspect executions and terminal results. |
| Mixed compute | Only the second reviewer runs on the box. Both outputs reach the local summary without a shared filesystem. |
| Restart service and worker | After one reviewer succeeds, restart using durable service storage. Its invocation count remains one. |
| Lost launch acknowledgement | Drop the connection after acceptance. Recover the existing attempt or expose unknown. Observe exactly one target invocation. |
| Confirmed failure and repeated retry signal | The failed step gets one extra attempt and the successful reviewer remains at one. |
| Replay | With providers unavailable, valid history replays with zero launches. A workflow that changes the recorded command sequence fails replay. |
| Bad input or output | Surface an actionable schema error and prevent invalid data reaching a dependent agent. |
| Native harnesses | Exercise a native session on each supported compute target and validate its result through the public API. |
