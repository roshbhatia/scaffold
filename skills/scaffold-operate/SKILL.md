---
name: scaffold-operate
description: "Start or inspect an existing Scaffold workflow or branch review. Use its run and step IDs to read logs, guide a running agent, follow up on its conversation, retry a failed attempt, or replay history."
---

Run `scaffold start WORKFLOW.ts` from the target checkout. Use `--input -` for JSON on stdin. A foreground start waits and prints the result. With `--detach`, save both IDs from stdout. Find a run with `scaffold list --json`. Inspect it with `scaffold tui ID` or `scaffold inspect ID --run RUN_ID`.

For a failed step, read `scaffold logs ID STEP stderr --run RUN_ID` on the owning worker. Retry a confirmed failure with `scaffold retry ID STEP ATTEMPT --run RUN_ID`. An unknown launch may still be running. Inspect the original target before issuing another launch. Retrieve the final value with `scaffold result ID --run RUN_ID`.

To steer an active attempt, use `scaffold guide ID STEP "instruction" --run RUN_ID` and check `scaffold guidance ID STEP --run RUN_ID` for delivery.

Use `scaffold talk ID STEP` on the worker to follow up on a Scaffold agent step. Add `--config TARGET.json` for a manually placed worker. For a command with a linked session, the CLI invokes the operator’s configured session opener.

For an existing branch review, `scaffold review --last --json` reads the saved result. Open it with `scaffold tui --last`. In that view, **l** shows logs, **n** reviews current edits and **t** opens the selected agent. A fresh `scaffold review --agent` invokes the selected model provider.

For offline replay, export `scaffold history ID FILE --run RUN_ID` and use `scaffold replay BUNDLE.json FILE` with the original bundle.
