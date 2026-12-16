---
name: scaffold-author
description: Author or change a durable TypeScript workflow for Scaffold when named steps need persisted results, retry, or replay across worker restarts.
---

Export a default `workflow(name, inputSchema, body)` and import `workflow` and `z` from `scaffold`. Give each step a unique ID. The workflow body replays, so put process launches, filesystem reads and model calls behind step APIs.

Use `run.exec` for an exit code and target-local log paths. Check the exit code before starting dependent work. Use `run.json(id, { argv, output, field? })` to validate JSON stdout and pass its value to another step. Select one top-level `field` to limit the value recorded in history. The worker keeps the original output. Use `run.agent` for a model call with a result schema.

A command without a workspace runs in a private worker directory. An explicit workspace binds a repository alias and full commit ID. Commands normally run in a detached checkout at that revision. Use `inWorktree: true` when a command needs live files or installed dependencies. It can modify the checkout. Attach an opaque `agentRef` when a command has an external conversation the operator can open.

Run `scaffold start ./workflow.ts --input input.json` to exercise the workflow. For separately placed workers, use `scaffold build ./workflow.ts bundle.json` and retain the exact bundle for replay.
