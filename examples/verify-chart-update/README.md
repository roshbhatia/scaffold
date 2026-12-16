# Verify a chart update

[The chart update workflow](workflow.ts) runs a command against a candidate commit, reads the pinned Helm package on a selected target, and asks Claude to inspect the upstream templates. The command returns its exit status and target-local log references. The reviewer returns findings with template paths.

Bind the candidate repository on the home worker. Bind a Git snapshot of the unpacked public chart to the same upstream alias and revision on both workers. The package worker needs Helm on its path. Save the input as `.scaffold/input.json`. Set `check` to the command you want to run in a clean checkout.

```json
{
  "candidate": { "repo": "candidate", "revision": "<candidate commit ID>" },
  "check": ["git", "diff", "--check", "HEAD^", "HEAD"],
  "upstream": { "repo": "upstream", "revision": "<upstream snapshot commit ID>" },
  "chart": "reloader",
  "repositoryUrl": "https://stakater.github.io/stakater-charts",
  "version": "2.2.21",
  "packageTarget": "box"
}
```

Build the bundle, deploy it to both workers, then submit it with the package target enabled.

```sh
node dist/cli.js build examples/verify-chart-update/workflow.ts .scaffold/chart.json
node dist/cli.js devbox-worker BOX .scaffold/chart.json --config .scaffold/box.json --directory /absolute/devbox/deployments
# In another shell, keep the home worker running.
node dist/cli.js worker .scaffold/chart.json --config .scaffold/local.json
# From the submitting shell:
node dist/cli.js run .scaffold/chart.json --input .scaffold/input.json --target local --targets box
```
