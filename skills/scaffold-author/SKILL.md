---
name: scaffold-author
description: Author or change a durable TypeScript workflow for Scaffold when named steps need persisted results, retry, or replay across worker restarts.
---

Start with the decision that needs to survive interruption. Give each command or model call a unique step ID. Use TypeScript to sequence steps, branch on recorded results or join independent steps. Export a default `workflow(name, inputSchema, body)` and import `workflow` and `z` from `scaffold`. The workflow body replays, so put process launches, filesystem reads and model calls behind step APIs.

Use `run.exec` for commands that report an exit code. Its `stdout` and `stderr` fields are paths to artifacts on the target. Check the exit code before starting dependent work. Use `run.json(id, { argv, output, field? })` for machine-readable stdout. The output schema validates the value before a dependent step runs. Select one top-level `field` to retain only that value in history. The worker keeps raw stdout and stderr. Pass `agentRef` to a command operating on a native `agents` session so the operator can resume that exact reference. Use `run.agent` when the step needs a model and give it a result schema. Pass the validated value to subsequent steps.

Omit the workspace for a controller command such as `agents review REF --json` or `ere --host HOST exec RUNNER -- ...`. It runs in a private directory on the worker. Each explicit workspace binds a repository alias and full commit ID. Commands normally run in a detached checkout of that commit. Use `inWorktree: true` when the command needs the real checkout, for example to query the session for that directory or use installed dependencies. That command sees live files and can modify them.

Compose sysinit tools at the worker that owns them. Pass options and values as separate argv entries. `agents sessions --host local --repo . --json` scopes discovery to the local checkout. Ere executes an argv in its own workspace with `ere --host HOST exec RUNNER -- COMMAND ARGS...`. Keep the host and runner explicit. Verify the guest revision when it matters to the result. A local commit pin does not attest to files on another machine.

For an Orc-owned graph, express stage dependencies, gates and retries in Orc. Cross into Scaffold when a separate workflow needs Temporal recovery or multiple workers. A named JSON artifact provides a handoff through `orc get artifact NAME --scope REPO --raw` and `scaffold start ... --input -`. For a task that only needs an Orc provider or a single queued command, use its native execution path.

Use `scaffold start ./workflow.ts --input input.json` to exercise a workflow. For manually placed workers, use `scaffold build ./workflow.ts bundle.json` and retain that exact bundle for replay. Keep task creation, terminal focus, new agents and handoffs within the user's requested scope.
