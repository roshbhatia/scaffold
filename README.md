# Scaffold

Scaffold lets you compose tools in TypeScript. A workflow can read typed JSON from one CLI, choose the next command, and pass it just the value it needs. Each named step records its result, so you can inspect a run or recover completed work after a worker restart. The control plane runs locally with Temporal.

Install from this checkout with `nix profile add .`. Run a workflow in the foreground to get its result, or add `--detach` to get IDs for a later inspection.

```sh
scaffold start check-commit       # check HEAD in the current Git repository
scaffold start ./workflow.ts --input input.json
scaffold                         # browse workflow runs
scaffold tui WORKFLOW_ID          # open one run
```

Pipe JSON into `--input -` to submit from another command. This also works with `--detach`. See [Check a package tag](examples/package-tag/) for a two-step program that reads a version from JSON and passes it to Git. Browse the [examples](examples/) for more runnable workflows.

### Choose repositories

A run can have zero or more repositories. `scaffold start` uses the current Git checkout when available. Use `--no-repo` for a repository-free run even inside a checkout. Repeat `--repo` to bind multiple checkouts and pin each HEAD when the run starts.

```sh
scaffold start ./workflow.ts --no-repo
scaffold start ./workflow.ts --repo api=../api --repo client=../client
```

Workflow code can read `run.repositories` alongside its own input. A step can take one pin as `workspace`, or a list as `workspaces` to put each checkout under its alias. With neither option the step starts in an empty directory. [Cross-repository example](examples/cross-repo-review/)

### Review a branch

```sh
scaffold review
scaffold tui --last
```

The CLI finds the branch’s merge base with the remote default branch, falling back to main or master. Use `--base REF` to choose another base. The patch check includes current edits and nonignored untracked files. A failed check prints its diagnostics and exits with status 1. Fix the issue and press **n** in the dashboard to review the new changes. Use **l** for step logs, **v** for the result, and **Esc** to browse previous runs.

To run your repository’s own check alongside the patch check, add `scaffold.review.json` at the worktree root. For example, this runs the project’s existing test command with its installed dependencies.

```json
{ "check": ["npm", "test"] }
```

Use `scaffold review --agent` or press **a** to add a reviewer. Scaffold uses the selected Ask provider and records findings as file paths and line numbers. Scaffold checks each cited location against the changed lines and flags unverifiable locations. Select the reviewer and press **t** for a follow-up. Choose the provider with `--provider NAME`, the repository’s `provider` setting, `ASK_PROVIDER`, or the Ask default. The optional `model` setting or `--model ID` selects a model. Install a compatible [provider](extras/README.md).

## Everyday commands

| Command | Use |
| --- | --- |
| `scaffold review --last --json` | Read the last review for this worktree and branch. |
| `scaffold review --again --detach` | Reuse the last review settings and continue working. |
| `scaffold start check-commit --repo ../my-project --detach` | Check another repository’s HEAD and return the run IDs immediately. |
| `scaffold list --status running` | Find active workflows. Pipe the output for JSON or pass `--json`. |
| `scaffold inspect ID` | See each recorded step, worker, phase, and attempt. |
| `scaffold logs ID STEP` | Read a command’s stdout. Append `stderr` for its error stream. |
| `scaffold talk ID STEP` | Open the selected agent’s follow-up conversation. |
| `scaffold result ID` | Wait for the final value. |
| `scaffold cancel ID` | Ask Temporal to cancel the workflow. An already launched external command or model call may continue on its worker. |

The dashboard refreshes every two seconds. It shows observed steps as they appear, including parallel steps. A failed step can leave its workflow running while it waits for a retry. Select that step and press **r**, or use `scaffold retry ID STEP ATTEMPT`.

## Talk to or guide an agent

Select an agent step and press **t**. Claude and Codex fork their recorded sessions. OpenCode forks its session for a separate conversation. New Strands runs save their message history on the worker so you can ask follow-ups with the original repository tools and provider. Enter `/exit` to leave a Strands conversation. Follow-ups leave the recorded workflow result intact.

To change an active step, press **g** or run `scaffold guide ID STEP "instruction"`. Use `scaffold guidance ID STEP` to see whether the attempt picked it up. Strands reads guidance before its next model call, Claude at tool completion or its stop hook, and OpenCode through its native steer inbox. Temporal routes the instruction to the selected worker and retains the receipt with that attempt. Codex SDK turns accept one prompt. Use **t** for a follow-up when the thread is recorded. A step that finishes first can leave an instruction queued.

Logs and conversations live on the worker. Local runs launched with `start` remember their configuration. For a manually configured or remote worker, run the command on that target with `--config TARGET.json`. Run IDs, step status and results are available anywhere that can reach the same Temporal namespace.

## Workers and providers

Local runs started with `scaffold start` keep their bundle, worker configuration and attempt files in `.scaffold/runs/ID/`. Set `SCAFFOLD_HOME` to share one state directory across checkouts. Branch reviews keep snapshots, worker configuration and logs under the worktree’s Git directory in `scaffold/`. Local Temporal listens on loopback. New services store history in `$XDG_STATE_HOME/scaffold/temporal.db` (default `~/.local/state/scaffold/temporal.db`). An explicit `SCAFFOLD_HOME` or an existing checkout database takes precedence. Set `TEMPORAL_ADDRESS` to use an existing service. The foreground worker exits when the workflow finishes. To resume polling after an interruption, use `scaffold worker .scaffold/runs/ID/bundle.json --config .scaffold/runs/ID/worker.json`.

Install an [optional provider](extras/README.md) on the worker for the Strands example. See [worker operations](docs/operations.md) for manual bundles, multiple targets, Namespace and offline replay. [Execution contract](docs/execution-contract.md) · [Qualification results](docs/qualification.md)

## Agent skills

The repository exposes `scaffold-author` and `scaffold-operate` through the Codex and Claude project skill directories. The Nix package also ships both under `share/scaffold/skills/` for use in a harness skill root outside this checkout.

## Verify

```sh
nix develop --command npm ci
nix develop --command npm ci --prefix tui
nix develop --command npm test
nix flake check
```

[Author workflows](skills/scaffold-author/SKILL.md) · [Operate runs](skills/scaffold-operate/SKILL.md) · [Formal verification](verification/README.md)
