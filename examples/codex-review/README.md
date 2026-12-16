# Review a commit with Codex

Sign in to Codex on the worker and make its `codex` CLI available on PATH.
From the Scaffold checkout, run:

```sh
scaffold start ./examples/codex-review --repo .
```

The [workflow](workflow.ts) opens a read-only Codex SDK thread in a checkout of the selected commit. It returns the commit subject and summary as validated JSON. To ask a follow-up from the worker, run `scaffold talk ID summarize-commit` with the workflow ID printed at startup. This forks the recorded Codex thread.
