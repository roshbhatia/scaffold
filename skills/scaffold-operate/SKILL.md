---
name: scaffold-operate
description: Submit, inspect, retry, and replay a scaffold workflow, or start a compatible local or Namespace worker.
---

For a branch review, run `scaffold review` anywhere inside the worktree. Use `scaffold review --last --json` to retrieve it or `scaffold` to reopen the dashboard. Select a check and press **l** for logs, **n** to review the current changes, or **a** to include the configured Ask reviewer.

For a local run, use `scaffold start EXAMPLE` or `scaffold start WORKFLOW.ts`. Run `scaffold` for the terminal dashboard or `scaffold list --json` for run IDs. From a checkout, use `nix run . --` followed by the same arguments. Select an agent step in the dashboard to talk to it or send guidance to its running attempt. Guidance receipts appear in Temporal. Native conversations and command logs use the worker’s local state.

For manually placed workers, resolve the Temporal address and namespace, bundle, target configuration and input. Start a worker with the exact bundle on each selected target. An existing Namespace box can receive the bundle and runtime through `devbox-worker`. Retain its detached execution reference for provider logs.

Submit with `node dist/cli.js run BUNDLE.json --input INPUT.json --target TARGET`. Add `--targets` for step overrides. Record the Workflow ID and Run ID. Use `inspect ID --run RUN_ID` to see the step, target, phase, attempt and execution or session reference.

For a failed eligible step, `retry ID STEP ATTEMPT --run RUN_ID` requests one new attempt. Check what the original process did before retrying a mutating command. An unknown launch may already be running. Inspect its original target's state and execution evidence. Reusing the state directory allows the worker to recover an already completed result.

Use `result ID --run RUN_ID` for the final value. Export with `history ID FILE --run RUN_ID`. Replay offline with `replay BUNDLE.json FILE`. A change to prompts or workflow logic uses a new bundle and a new execution.
