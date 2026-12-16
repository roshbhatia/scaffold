# Scaffold

Run a TypeScript workflow against a Git commit. Open the terminal dashboard to see its steps, inspect a failure, retry it, or talk to the agent that ran it.

From this checkout with Nix installed, try the Git-only example.

```sh
nix run . -- start check-commit
nix run .
```

The first command prepares the CLI, reuses or starts local Temporal, runs a worker, and prints the result. The dashboard also lets you start the example with **n**. Use **Enter** to inspect a run and the arrow keys to select a step. The footer shows the actions for your selection.

Install the CLI with `nix profile add .` to use the shorter `scaffold` commands below.

## Everyday commands

| Command | Use |
| --- | --- |
| `scaffold examples` | List the bundled workflows. Each has its own [directory and instructions](examples/README.md). |
| `scaffold start check-commit --repo ../my-project --detach` | Check another repository’s HEAD and return the run IDs immediately. |
| `scaffold list --status running` | Find active workflows. Pipe the output for JSON or pass `--json`. |
| `scaffold inspect ID` | See each recorded step, worker, phase, and attempt. |
| `scaffold logs ID STEP` | Read a command’s stdout. Append `stderr` for its error stream. |
| `scaffold talk ID STEP` | Open the selected agent’s follow-up conversation. |
| `scaffold result ID` | Wait for the final value. |
| `scaffold cancel ID` | Ask Temporal to cancel the workflow. An already launched external command or model call may continue on its worker. |

The dashboard refreshes every two seconds. It shows observed steps as they appear, including parallel steps. A failed step can leave its workflow running while it waits for a retry. Select that step and press **r**, or use `scaffold retry ID STEP ATTEMPT`.

## Talk to or guide an agent

Select an agent step and press **t**. Claude forks its recorded session. OpenCode forks its session for a separate conversation. New Strands runs save their message history on the worker so you can ask follow-ups with the original repository tools and provider. Enter `/exit` to leave a Strands conversation. Follow-ups leave the recorded workflow result intact.

To change an active step, press **g** or run `scaffold guide ID STEP "instruction"`. Use `scaffold guidance ID STEP` to see whether the attempt picked it up. Strands reads guidance before its next model call, Claude at tool completion or its stop hook, and OpenCode through its native steer inbox. Temporal routes the instruction to the selected worker and retains the receipt with that attempt. A step that finishes first can leave an instruction queued.

Logs and conversations live on the worker. Local runs launched with `start` remember their configuration. For a manually configured or remote worker, run the command on that target with `--config TARGET.json`. Run IDs, step status and results are available anywhere that can reach the same Temporal namespace.

## Workers and providers

Local runs keep their bundle, worker configuration and attempt files in `.scaffold/runs/ID/`. Set `SCAFFOLD_HOME` to share one state directory across checkouts. Local Temporal listens on loopback and keeps history in `.scaffold/temporal.db`. Set `TEMPORAL_ADDRESS` to use an existing service. The foreground worker exits when the workflow finishes. To resume polling after an interruption, use `scaffold worker .scaffold/runs/ID/bundle.json --config .scaffold/runs/ID/worker.json`.

Install an [optional provider](extras/README.md) on the worker for the Strands example. See [worker operations](docs/operations.md) for manual bundles, multiple targets, Namespace and offline replay. [Execution contract](docs/execution-contract.md) · [Qualification results](docs/qualification.md)

## Verify

```sh
nix develop --command npm ci
nix develop --command npm test
nix flake check
```

[Author workflows](skills/scaffold-author/SKILL.md) · [Operate runs](skills/scaffold-operate/SKILL.md) · [Formal verification](verification/README.md)
