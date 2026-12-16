# Run workers manually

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
node dist/cli.js build examples/review/workflow.ts .scaffold/review.json
node dist/cli.js worker .scaffold/review.json --config .scaffold/local.json
```

In another shell, save `{"repo":"example","revision":"<full commit ID>"}` to `.scaffold/input.json` and submit the run. Each attempt materializes that commit in its own checkout. Configure the selected harnesses on the target before submitting work. Claude uses the Claude Agent SDK. OpenCode discovers the target-local v2 service and its authentication, or connects to an explicit `opencodeUrl`. The optional `opencodeModel` object selects a `providerID` and model `id`.

For a native Codex step, set `harness: "codex"` in the workflow and include `"codex"` in a manually configured worker’s `harnesses`. The local `scaffold start` worker enables it by default. The TypeScript SDK invokes the worker’s signed-in `codex` on PATH, runs read-only in the pinned checkout and records the thread ID. The workflow validates its structured response. `scaffold talk` opens `codex fork` on that worker. See the [example](../examples/codex-review/) and [Codex SDK documentation](https://learn.chatgpt.com/docs/codex-sdk).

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

See the [chart update example](../examples/verify-chart-update/) for a complete multi-target input.

## Inspect and recover

Inspection reads the last recorded step state from Temporal even when the worker is offline. Each step records its target, requested revision, phase, attempt and known execution reference. A successful command returns its exit code and references of the form `target/attempt-key/stdout` and `target/attempt-key/stderr`. Read the files under that target's state directory. Agent results are validated against the author's schema before the workflow uses them.

```sh
node dist/cli.js retry WORKFLOW_ID STEP FAILED_ATTEMPT --run RUN_ID
node dist/cli.js history WORKFLOW_ID .scaffold/history.json --run RUN_ID
node dist/cli.js replay .scaffold/review.json .scaffold/history.json
```

A retry signal applies only to the identified failed attempt. An unknown launch waits for evidence on its original target. Offline replay uses the saved event history and workflow bundle. Retain both with the dependency lock for as long as the run needs to be replayable. Scaffold also accepts bundles built with the identical dependencies immediately before the project rename. Historical Temporal task queues and memo keys keep their original names so workers can resume those runs.

Workflow source and command steps execute with the worker's authority. Use trusted workflow authors, isolate worker accounts or machines according to the commands they can run, and restrict access to Temporal and the worker state directory. Histories contain inputs and results. Supply credentials through the target environment. The local Temporal development server is for development and integration tests.
