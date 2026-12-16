# Optional providers

Install Ask and one model provider on the worker that runs a Strands step. The [examples](../examples/README.md) use the same workflow with either of these providers.

| Package | Worker | Model access |
| --- | --- | --- |
| `fm` | Apple Silicon Mac with Apple Foundation Models available | Run `fm models` to check the on-device model. |
| `opencode` | Linux or Apple Silicon Mac | Select a model available to OpenCode on that worker. |

From the Scaffold checkout, install the packages into a project-local Nix profile. This example selects `fm`. Substitute `opencode` on a Linux worker. A remote worker needs its own installation.

```sh
mkdir -p .scaffold
profile="$PWD/.scaffold/providers"
nix profile add --profile "$profile" ./extras#ask ./extras#fm
export PATH="$profile/bin:$PATH"
export ASK_PROVIDER_PATH="$profile/share/ask/providers${ASK_PROVIDER_PATH:+:$ASK_PROVIDER_PATH}"
ask provider validate fm
```

Run the worker in this shell. Set `"strandsAsk": {"provider": "fm"}` in its target JSON, or set `"strandsAsk": {}` to use Ask’s normal provider selection. For OpenCode, set `"strandsAsk": {"provider": "opencode", "model": "provider/model"}` with an ID from `opencode models`.

The extras flake exposes Ask’s provider packages by name and pins their source in [flake.lock](flake.lock). Each provider package supplies its executable and `provider/v1` manifest. List packages for your platform from the checkout with `nix flake show ./extras`. Installing a provider is independent of building a workflow bundle. [Ask provider catalog](https://github.com/roshbhatia/ask/tree/f21aa596de6a592b66952a36661084bda73fbe9e/extras)

The pinned catalog also exposes `antigravity`, `claude`, `codex`, `copilot`, `crush`, `cursor`, `devin`, `fx`, `goose`, and `pi`. Install a model provider with `./extras#NAME` alongside `./extras#ask`.

## Open linked sessions

Install `nix profile add ./extras#agents-session` on an operator machine with the `agents` CLI available. It supplies `scaffold-open-session`, which runs `agents resume REF`. The TUI invokes it when you press **t** on a command step with an `agentRef`. To use a different opener, set `SCAFFOLD_SESSION_OPENER` to an executable that accepts the reference as one argument.

## Verify OpenCode on Linux

Run `gh workflow run linux-provider.yml -f runner=ubuntu-24.04` to install Ask and OpenCode in a fresh profile and run [package-info.ts](../examples/package-info/workflow.ts) against a temporary Temporal service. The check calls the OpenCode model and compares the result with the package name and version in a synthetic Git commit.

To use the operator’s Temporal service, dispatch with `-f runner=scaffold-linux`. Register a disposable Linux runner with that label, `nix` on the runner service’s `PATH`, flakes enabled, and `TEMPORAL_ADDRESS` set to an address the runner can reach. If the runner uses Docker, start it with `--init` so the container reaps exited children during Ask’s cancellation test. The worker and OpenCode run on Linux.
