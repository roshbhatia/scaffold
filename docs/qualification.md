# Runtime qualification

The current release candidate has local recovery coverage and live Namespace command and replay coverage. A production sign-off also requires the target and native harness checks below.

| Check | Evidence |
| --- | --- |
| Concurrent launch and lost acknowledgement | The activity test submits the same attempt twice and records one execution reference. A reserved attempt with no process evidence stays unknown. |
| Session reconciliation | The OpenCode transport fixture loses the prompt reply. Observation reads the original session, accepts its terminal result, and retains it for subsequent reads. The fixture records every HTTP method and path. |
| Worker and service restart | The integration test uses a real SQLite-backed Temporal development service. It kills the home worker, inspects recorded state, restarts the service, and resumes the same execution on its pinned bundle. |
| Target routing and retry | Two target queues use separate state directories. The second worker encounters a confirmed preparation failure. Duplicate retry signals advance that reviewer once. A successful reviewer keeps its original attempt. |
| Offline replay | After stopping both workers and the service, replay succeeds with the original bundle and detects a deliberately incompatible workflow. |
| Namespace transport | On December 16, 2026, two parallel Helm command steps completed on a private Linux amd64 Namespace devbox. A mixed run applied candidate updates locally, checked the public archives on the box and rendered both previews locally. Both histories replayed with their original bundle. An in-flight Helm step also survived replacement of the devbox worker with the renamed runtime. It finished on attempt one with its original execution reference, and its exported history replayed. |
| Production Temporal service | Development persistence and recovery are exercised locally. Qualification on the operator's service also needs its endpoint, namespace, and authentication. |

Run the automated suite with `nix develop --command npm test`. Run `nix flake check` for the bounded TLA+ safety check and the two diagnostic cases. The three native harnesses have separate qualification because their authentication, session APIs and model access differ.

The opt-in command below uses the selected real harness on two target queues and passes both validated results to a third agent. It creates a temporary Git repository containing synthetic data. It invokes the model configured for that harness.

```sh
SCAFFOLD_TEST_HARNESS=claude nix develop --command npm test
```

The local Claude qualification on December 16, 2026 produced three distinct native session references. The first two sessions returned the string `cerulean` and the integer `17`. The synthesis session received those values and returned `cerulean-17`. Only the deliberately failed reviewer advanced to attempt two. The recorded result and original sessions remained inspectable.

The [chart update example](../examples/verify-chart-update.ts) also completed against a real candidate commit. The home worker checked the commit and ran a native Claude session against the unpacked public chart. The Namespace worker read the pinned upstream package with Helm. Offline replay completed using the exported history. The Temporal development service ran on the box. Target-local logs and workspaces need separate retention when an operator expires a box.

Use `opencode` or `strands` for their corresponding native checks. OpenCode requires a service with an authenticated model. The default Strands model requires Amazon Bedrock access. Remote native harness sessions and recovery after a devbox restart still need live qualification.
