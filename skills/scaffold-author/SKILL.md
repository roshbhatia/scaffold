---
name: scaffold-author
description: Write and bundle a TypeScript multi-agent workflow for the scaffold Temporal runtime. Use for a new workflow or a revision to its steps, placement, or data handoffs.
---

Import `workflow` and `z` from `scaffold`. Export one default definition. Validate the submission with an input schema. Give each invocation of `run.agent` or `run.exec` a stable, unique step ID. Pass validated data between steps and use ordinary TypeScript branching or `Promise.all` for control flow.

Use a configured repository alias and full Git commit for every workspace. Each attempt opens a separate checkout. A step that needs another step's findings accepts them as input. Command stdout and stderr are target-local artifact references.

Let steps inherit the submission target unless a worker needs different compute. A target override must appear in the submission's target list, and its worker must load the same bundle. Keep model calls, file access and subprocesses inside activities. The workflow body is replayed.

Build the source with `node dist/cli.js build SOURCE.ts BUNDLE.json`. Retain the exact emitted bundle for its workers and history replay. The review example in the repository shows two independent harnesses and a synthesis step.
