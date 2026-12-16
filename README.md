# Scaffold

Scaffold runs TypeScript workflows that need to remember which steps finished. A workflow can read a value from one CLI, use it in another command, and recover its completed steps after a worker restart. The control plane runs locally with Temporal.

Install from this checkout with `nix profile add .`. Run a workflow in the foreground to get its result, or add `--detach` to get IDs for a later inspection.

```sh
scaffold start ./workflow.ts --input input.json
scaffold                         # browse workflow runs
scaffold tui WORKFLOW_ID          # open one run
```

Pipe JSON into `--input -` to submit from another command. This also works with `--detach`.

### Compose with sysinit

Start with the command that does the work. To talk to one agent, use `agents resume REF`. To run a check in an existing sandbox, use `ere --host HOST exec RUNNER -- COMMAND`. Introduce a workflow when someone needs to coordinate several agents or when a later step needs a recorded result.

The [verify-session workflow](examples/verify-session/) reads a revision from an existing conversation using `agents review REF --json`. Ere runs the supplied check inside the selected sandbox when its HEAD matches. Scaffold records the outcome and retains the native session reference for follow-up.

| What you need | Owner |
| --- | --- |
| Track work and its acceptance criteria | Taskwarrior |
| Select a checkout | `sy` |
| Schedule a task-linked command | `task-queue submit --task UUID --cwd CHECKOUT -- scaffold start ...` |
| Operate a local harness graph, approve its stages, and retain its artifacts | Orc |
| Run a durable TypeScript workflow across workers and replay its recorded steps | Scaffold and Temporal |
| Run an argv in a persistent sandbox | `ere --host HOST exec RUNNER -- COMMAND ...` |
| Inspect a native conversation, attach its terminal, or resume it | `agents review REF`, `agents attach REF`, `agents resume REF` |

Orc and Scaffold both execute graphs. Give each graph one owner for dependencies, retries and completion. Use Orc when an orchestrator delegates to a child, waits for its report and asks a reviewer to approve the next stage. Use Scaffold when an unattended check needs to resume from a completed step after a worker restarts. If both apply, keep the approval in Orc and pass the approved input once. From the checkout that owns a commit-check artifact, run the following pipeline.

```sh
orc get artifact "$artifact" --scope "$PWD" --raw |
  scaffold start check-commit --repo "$PWD" --input -
```

The foreground pipeline exits when the check finishes. Queue that form when the queue attempt should report the check’s outcome. With `--detach`, the caller finishes at submission and Temporal tracks completion. Publish a result back to Orc only when another stage consumes it. See the [Orc handoff example](examples/orc-handoff/).

Use `run.exec` for an exit code and log paths. Use `run.json` for a value that another step needs. A command without a workspace runs in a private directory on the worker. Set `field` to record one top-level JSON field in Temporal. The worker retains the original stdout locally. Set `agentRef` on a command tied to a native session to expose it in inspection and the TUI.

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
