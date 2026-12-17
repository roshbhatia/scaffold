---
name: scaffold-author
description: "Write or change a Scaffold TypeScript workflow. Use for code mode when an agent composes tools into a reusable program, passes typed results between commands, or needs named steps it can inspect and recover."
---

Use TypeScript for the decisions between tools. For example, read a manifest with `run.json`, branch on its validated version, and pass that version as one argument to the next CLI. Keep a one-off command or a short pipeline in the shell when its output answers the request directly.

Export a default `workflow(name, inputSchema, body)` and import `workflow` and `z` from `scaffold`. Give each step a unique ID. The workflow body replays, so put process launches, filesystem reads and model calls behind step APIs.

Use `run.exec` for an exit code and target-local log paths. Check the exit code before starting dependent work. Use `run.json(id, { argv, output, field? })` to validate JSON stdout and pass its value to another step. Select one top-level `field` to limit the value recorded in history. The worker keeps the original output. Use `run.agent` for a model call with a result schema.

A run can bind zero or more repositories. Read its pinned `{ repo, revision }` values from `run.repositories`. Pass `workspace` for a checkout at the step root, or `workspaces` to clone selected checkouts in sibling directories named by alias. A command or agent without a workspace runs in a private worker directory. An explicit workspace binds a repository alias and full commit ID. Commands normally run in a detached checkout at that revision. Use `inWorktree: true` when a command needs live files or installed dependencies. It can modify the checkout. Attach an opaque `agentRef` when a command has an external conversation the operator can open.

Run `scaffold start ./workflow.ts --input input.json` to exercise the workflow. For separately placed workers, use `scaffold build ./workflow.ts bundle.json` and retain the exact bundle for replay.
