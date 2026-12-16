---
name: scaffold-operate
description: Start, inspect, recover, or replay an existing Scaffold Temporal workflow. Use for a Scaffold run, a branch review already tracked by Scaffold, or a task-queue attempt running Scaffold.
---

Run `scaffold start WORKFLOW.ts` from the target checkout. Pipe a producer’s JSON into `--input -` when the input comes from another CLI. A foreground start waits for the workflow and prints its result. Use `--detach` for an interactive submission and retain both IDs from stdout. Use `scaffold tui ID` to open a run directly. On a command linked with `agentRef`, **t** passes the exact reference to `agents resume`. Use `scaffold list --json` to find an existing run and `scaffold inspect ID --run RUN_ID` for its steps, target and attempt number.

In sysinit, keep the Taskwarrior UUID, queue attempt, Temporal run and native session reference distinct. If the user requested a queued execution, use the foreground command so the queue observes the workflow’s exit:

```sh
task-queue submit --task "$task_uuid" --cwd "$checkout" -- scaffold start "$workflow"
```

For a failed step, inspect `scaffold logs ID STEP` and its `stderr` stream on the owning worker. Retry a confirmed failure with `scaffold retry ID STEP ATTEMPT --run RUN_ID`. An unknown launch may still be running. Inspect the original target before issuing another launch. Retrieve the final value with `scaffold result ID --run RUN_ID`.

For a conversation started outside Scaffold, use `agents sessions --repo . --json` and keep the returned `ref` intact. `agents review REF --json` reads its evidence. Use `agents attach REF` for a live terminal, or `agents resume REF` for a saved conversation that advertises resume. For an Ere thread, preserve its host and thread ID and use `ere --host HOST continue THREAD` when continuation is requested. For a Scaffold agent step, use `scaffold talk ID STEP` on its worker. Add `--config TARGET.json` for a manually placed worker.

For an existing branch review, `scaffold review --last --json` reads the saved result. Open it with `scaffold tui --last`. In that view, **l** shows logs, **n** reviews current edits and **t** opens the selected Scaffold agent. A fresh `scaffold review --agent` invokes the selected Ask provider.

At an Orc handoff, keep the Orc workspace and artifact name alongside the Temporal workflow and run IDs. Read a detached execution with `scaffold result ID --run RUN_ID` before publishing its result. Use the original IDs to recover a submission. Orc owns its sessions and approvals, and a Scaffold cancellation acts on the Temporal execution.

For offline replay, export `scaffold history ID FILE --run RUN_ID` and use `scaffold replay BUNDLE.json FILE` with the original bundle.
