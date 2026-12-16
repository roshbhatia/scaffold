# Review a change

[The workflow](workflow.ts) sends the same revision to Claude and OpenCode in parallel. Claude then synthesizes the two reviews into a list of files and findings.

Bind your repository as `example` in the worker configuration. Enable `claude` and `opencode` and supply the paths to the `review-change-groups` and `review-call-graph` skills. The [worker configuration example](../../docs/operations.md) shows the fields. With both harnesses configured locally, run from the Scaffold checkout.

```sh
nix run . -- start review --config .scaffold/local.json
```

Open the dashboard to follow **changes**, **callers**, and **summary**. To move the second reviewer to another worker, set `secondTarget` in the workflow input and follow the [target placement instructions](../../docs/operations.md#target-placement).
