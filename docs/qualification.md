# Runtime qualification

Scaffold uses a persistent Temporal CLI service on the operator's machine for the local control plane. The checks below cover worker placement, recovery, replay, and native provider behavior.

| Check | Evidence |
| --- | --- |
| Concurrent launch and lost acknowledgement | The activity test submits the same attempt twice and records one execution reference. A reserved attempt with no process evidence stays unknown. |
| Session reconciliation | The OpenCode transport fixture loses the prompt reply. Observation reads the original session, accepts its terminal result, and retains it for subsequent reads. The fixture records every HTTP method and path. |
| Worker and service restart | The integration test uses a real SQLite-backed Temporal development service. It kills the home worker, inspects recorded state, restarts the service, and resumes the same execution on its pinned bundle. |
| Target routing and retry | Two target queues use separate state directories. The second worker encounters a confirmed preparation failure. Duplicate retry signals advance that reviewer once. A successful reviewer keeps its original attempt. |
| Offline replay | After stopping both workers and the service, replay succeeds with the original bundle and detects a deliberately incompatible workflow. |
| Namespace transport | On December 16, 2026, two parallel Helm command steps completed on a private Linux amd64 Namespace devbox. A mixed run applied candidate updates locally, checked the public archives on the box and rendered both previews locally. Both histories replayed with their original bundle. An in-flight Helm step also survived replacement of the devbox worker with the renamed runtime. It finished on attempt one with its original execution reference, and its exported history replayed. |
| Local control plane and native OpenCode placement | With Temporal CLI running on the operator’s machine, the same bundle ran locally, entirely on a private Namespace devbox, and with one reviewer on the box. All three runs returned `cerulean-8` from three distinct native sessions and replayed offline. Both box placements completed on attempt one. In the local run the model returned a bare string for the summary. Only that step was retried, and its second response passed JSON validation. |
| Namespace shutdown | Two commands each recorded one start on a private persistent Linux devbox. After the worker was paused, one command wrote its terminal result. The other was still running at shutdown. The next boot had a different Linux boot ID. With the same state directory and SQLite database, the worker recovered the saved result and completed its dependent step. The interrupted attempt remained `unknown` after a retry signal. Both commands retained their original execution references and single start markers. Both histories replayed offline. |

Run the automated suite with `nix develop --command npm test`. Run `nix flake check` for the bounded TLA+ safety check and the two diagnostic cases. The native harnesses have separate qualification because their authentication, session APIs and model access differ.

The opt-in command below uses the selected real harness on two target queues and passes both validated results to a third agent. It creates a temporary Git repository containing synthetic data. It invokes the model configured for that harness.

```sh
SCAFFOLD_TEST_HARNESS=claude nix develop --command npm test
```

The local Claude qualification on December 16, 2026 produced three distinct native session references. The first two sessions returned the string `cerulean` and the integer `17`. The synthesis session received those values and returned `cerulean-17`. Only the deliberately failed reviewer advanced to attempt two. The recorded result and original sessions remained inspectable.

The [chart update example](../examples/verify-chart-update/workflow.ts) also completed against a real candidate commit. The home worker checked the commit and ran a native Claude session against the unpacked public chart. The Namespace worker read the pinned upstream package with Helm. Offline replay completed using the exported history. The Temporal development service ran on the box. Target-local logs and workspaces need separate retention when an operator expires a box.

For OpenCode, start a target-local service with access to the selected model. This command exercises reviewer handoff, worker and service restart, retry, and offline replay. Omit the model override to use the service's default.

```sh
SCAFFOLD_TEST_HARNESS=opencode SCAFFOLD_TEST_OPENCODE_MODEL=opencode/mimo-v2.6-flash-free nix develop --command npm test
```

OpenCode 2.4.1 passed the local integration test with three distinct native sessions and returned `cerulean-17`. The adapter reads the model's completed reply to the submitted prompt. A later synthetic Plan-mode message and its acknowledgement can appear in the same session.

For Strands with Ask, select the configured provider or pass an installed provider name in place of `default`.

```sh
SCAFFOLD_TEST_HARNESS=strands SCAFFOLD_TEST_STRANDS_ASK=default nix develop --command npm test
```

The local Strands run used Ask’s `fm` provider and returned `cerulean-17` after service restart and retry. The mixed workflow used `fm` locally and Ask’s `opencode` provider on the devbox. It returned `cerulean-8`. The same bundle ran entirely on the devbox with the same result. Both runs used the local Temporal CLI service, completed all three steps on attempt one, and replayed offline. After the devbox expired and the local CLI service restarted, all five OpenCode and Strands placement runs remained inspectable as completed.

On December 16, 2026, fresh Linux ARM64 and x86-64 runners installed `./extras#ask` and `./extras#opencode` into empty Nix profiles. Both ran [package-info.ts](../examples/package-info/workflow.ts) with OpenCode 2.4.1 and `opencode/mimo-v2.6-flash-free`. Each returned the name and version from its pinned Git fixture on the first Strands step attempt. The ARM64 worker used the operator’s Temporal service, where its result remained readable after the runner exited. The hosted x86-64 runner used a temporary service. [ARM64 run](https://github.com/roshbhatia/scaffold/actions/runs/49885782021/attempts/3) · [Hosted run](https://github.com/roshbhatia/scaffold/actions/runs/49885766805)

The Codex SDK passed the local integration test with three native threads. The test returned `cerulean-17` from typed string and integer inputs, retried the failed target once, and replayed the saved history offline. Run it with `SCAFFOLD_TEST_HARNESS=codex nix develop --command npm test` on a worker with Codex signed in.

The Strands direct Bedrock path is unqualified. Native Claude on Namespace requires Claude authentication on the devbox.
