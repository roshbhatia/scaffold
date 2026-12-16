# scaffold

Write a multi-agent workflow as a TypeScript function. Temporal records its steps. Named workers run agent sessions and commands in target-local checkouts. A run chooses its default target and each step can select another registered worker. [Execution contract](docs/execution-contract.md)

Start with the [runnable examples](examples/README.md). Strands workers can install [optional model providers](extras/README.md) separately.

## Run locally

Enter the shell, install the locked dependencies, and build the CLI.

```sh
nix develop
npm ci
npm run build
mkdir -p .scaffold
temporal server start-dev --ip 127.0.0.1 --db-filename .scaffold/temporal.db
```

Leave Temporal running on this machine. Its web UI is at `http://localhost:8233`, and its SQLite database retains workflow history across restarts. In a second shell, create a target configuration. All paths are absolute and belong to the machine that runs the worker.

```json
{
  "target": "local",
  "state": "/absolute/persistent/scaffold-state",
  "repositories": { "example": "/absolute/path/to/repository" },
  "harnesses": ["claude", "opencode"],
  "skills": {
    "review-change-groups": "/absolute/path/to/review-change-groups/SKILL.md",
    "review-call-graph": "/absolute/path/to/review-call-graph/SKILL.md"
  }
}
```

Save it as `.scaffold/local.json`. Build the example bundle and start a worker.

```sh
node dist/cli.js build examples/review.ts .scaffold/review.json
node dist/cli.js worker .scaffold/review.json --config .scaffold/local.json
```

In another shell, save `{"repo":"example","revision":"<full commit ID>"}` to `.scaffold/input.json` and submit the run. Each attempt materializes that commit in its own checkout. Configure the selected harnesses on the target before submitting work. Claude uses the Claude Agent SDK. OpenCode discovers the target-local v2 service and its authentication, or connects to an explicit `opencodeUrl`. The optional `opencodeModel` object selects a `providerID` and model `id`.

Strands can list or read files from the selected Git revision. Add `"strands"` to the worker’s `harnesses` and `"strandsAsk": {}` to use the target’s configured Ask provider for model calls. Set `"strandsAsk": {"provider": "opencode", "model": "opencode/mimo-v2.6-flash-free"}` to select a specific installed provider and model. Run `ask provider list` on that target to see its choices. Ask owns manifest discovery and authentication through the selected provider. Strands executes its repository tools and validates the final answer. Omitting `strandsAsk` preserves the SDK’s Bedrock default.

```sh
node dist/cli.js run .scaffold/review.json --input .scaffold/input.json --target local
node dist/cli.js inspect WORKFLOW_ID --run RUN_ID
node dist/cli.js result WORKFLOW_ID --run RUN_ID
```

## Target placement

Workers can run as native processes locally or on a VM, through an SSH session, or under a container or job supervisor. Each worker polls its target's Temporal queue. A target name must consistently identify the same durable state directory and repository bindings. The submitting machine and workers require access to the same Temporal address and namespace. Set `TEMPORAL_ADDRESS`, `TEMPORAL_NAMESPACE`, `TEMPORAL_TLS=1`, and, when applicable, `TEMPORAL_API_KEY` in the process environment. For mTLS set `TEMPORAL_TLS_CERT` and `TEMPORAL_TLS_KEY` to certificate and key files on that machine. Set `TEMPORAL_TLS_CA` when using a private CA.

For an existing Linux Namespace devbox, configure the target paths, Node 22+, Git, npm, harness authentication and Temporal access on the box. Use its target name in `.scaffold/box.json`. The deployment includes the built runtime, lockfile, workflow bundle and target configuration.

With Temporal running locally, open a reverse tunnel in a separate terminal using the SSH hostname from Namespace. Port 7233 on the box must be available. Keep the tunnel open while the worker polls.

```sh
ssh -N -o ExitOnForwardFailure=yes -R 127.0.0.1:7233:127.0.0.1:7233 BOX.devbox.namespace
```

The worker can now reach the local service at its default address. Start it from the checkout.

```sh
node dist/cli.js devbox-worker BOX .scaffold/review.json --config .scaffold/box.json --directory /absolute/devbox/deployments
```

Use the returned execution ID with `devbox logs BOX EXEC_ID`. Keep the target's state directory on persistent storage outside the deployment directory. A detached worker can outlive its submitting shell. Stopping the devbox stops its processes. Select the devbox target at submission to run the whole workflow there. For a mixed run, start both workers with the same bundle, add the box target to `--targets`, and set `secondTarget` in the example input.

### Verify a chart update

[The chart update workflow](examples/verify-chart-update.ts) runs a command against a candidate commit, reads the pinned Helm package on a selected target, and asks Claude to inspect the upstream templates. The command returns its exit status and target-local log references. The reviewer returns findings with template paths.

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
node dist/cli.js build examples/verify-chart-update.ts .scaffold/chart.json
node dist/cli.js devbox-worker BOX .scaffold/chart.json --config .scaffold/box.json --directory /absolute/devbox/deployments
# In another shell, keep the home worker running.
node dist/cli.js worker .scaffold/chart.json --config .scaffold/local.json
# From the submitting shell:
node dist/cli.js run .scaffold/chart.json --input .scaffold/input.json --target local --targets box
```

## Inspect and recover

Inspection reads the last recorded step state from Temporal even when the worker is offline. Each step records its target, requested revision, phase, attempt and known execution reference. A successful command returns its exit code and references of the form `target/attempt-key/stdout` and `target/attempt-key/stderr`. Read the files under that target's state directory. Agent results are validated against the author's schema before the workflow uses them.

```sh
node dist/cli.js retry WORKFLOW_ID STEP FAILED_ATTEMPT --run RUN_ID
node dist/cli.js history WORKFLOW_ID .scaffold/history.json --run RUN_ID
node dist/cli.js replay .scaffold/review.json .scaffold/history.json
```

A retry signal applies only to the identified failed attempt. An unknown launch waits for evidence on its original target. Offline replay uses the saved event history and workflow bundle. Retain both with the dependency lock for as long as the run needs to be replayable. Scaffold also accepts bundles built with the identical dependencies immediately before the project rename. Historical Temporal task queues and memo keys keep their original names so workers can resume those runs.

Workflow source and command steps execute with the worker's authority. Use trusted workflow authors, isolate worker accounts or machines according to the commands they can run, and restrict access to Temporal and the worker state directory. Histories contain inputs and results. Supply credentials through the target environment. The local Temporal development server is for development and integration tests.

## Verify

```sh
nix flake check
nix develop --command npm ci
nix develop --command npm test
```

The tests start an isolated persistent Temporal service, interrupt a worker, restart the service, complete a mixed-target run, and replay its exported history with the service stopped. The mixed-target fixture uses two local workers. To qualify a configured native harness against a synthetic Git repository, run `SCAFFOLD_TEST_HARNESS=claude nix develop --command npm test` or substitute `opencode` or `strands`. This mode invokes a real model. [Qualification matrix](docs/qualification.md) · [Formal verification](verification/README.md)

The repository also includes skills for [authoring workflows](skills/scaffold-author/SKILL.md) and [operating runs](skills/scaffold-operate/SKILL.md).
