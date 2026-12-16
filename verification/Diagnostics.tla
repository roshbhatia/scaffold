---------------------------- MODULE Diagnostics ----------------------------
EXTENDS AgentRun

UnsafeMayBegin(phase) == phase \in {"ready", "failed", "unknown"}
NoRecoveredMixedRun ==
    ~(plan = Plan("local", "devbox") /\ step["summary"].phase = "done"
      /\ step["callers"].attempts = 2)

=============================================================================
