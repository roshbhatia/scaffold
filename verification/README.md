# Verify workflow execution

Run the bounded model checker from the repository root.

```sh
nix develop --command tlc -workers 2 -config verification/AgentRun.cfg verification/AgentRun.tla
```

The model covers two parallel reviewers and one dependent summary, two attempts per step, and local, devbox, and mixed placement. The provider may accept a submitted command before or after the worker loses contact. An operator may observe an execution after reconnecting when the provider can identify the attempt. An unidentifiable attempt may remain unknown indefinitely.

The configuration checks the maximum number of concurrent executions per step, retry eligibility after failure, successful output count, output recording, join ordering, placement and read-only history inspection. The model assumes one provider execution per delivered submission and truthful terminal outcomes. It abstracts persistence into atomic state transitions. Production adapters need separate tests for identity, durable storage, workspace delivery and recovery.

Run `nix flake check` to check safety and both diagnostic cases. The unsafe variant permits retry from an unknown launch and must violate `OneLiveAttempt`. The reachability check must find a completed mixed-placement run with a successful second attempt. A parse failure, a different invariant failure, or a diagnostic that unexpectedly passes causes the Nix check to fail.
