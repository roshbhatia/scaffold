----------------------------- MODULE AgentRun -----------------------------
EXTENDS Naturals, TLC

Steps == {"changes", "callers", "summary"}
Reviewers == Steps \ {"summary"}
Plan(default, other) == [s \in Steps |-> IF s = "callers" THEN other ELSE default]

VARIABLES plan, step, replayed
vars == <<plan, step, replayed>>
Empty == [phase |-> "ready", attempts |-> 0, starts |-> 0, errors |-> 0,
          outputs |-> 0, location |-> "none"]
Init == /\ plan \in {Plan("local", "local"), Plan("devbox", "devbox"),
                     Plan("local", "devbox")}
        /\ step = [s \in Steps |-> Empty]
        /\ replayed = FALSE

Live(s) == step[s].starts - (step[s].errors + step[s].outputs)
Ready(s) == s \in Reviewers \/ (\A r \in Reviewers : step[r].phase = "done")

MayBegin(phase) == phase \in {"ready", "failed"}

Begin(s) ==
    /\ Ready(s)
    /\ MayBegin(step[s].phase)
    /\ step[s].attempts < 2
    /\ step' = [step EXCEPT ![s].phase = "sending", ![s].attempts = @ + 1]
    /\ UNCHANGED <<plan, replayed>>

\* The provider can accept the request before the worker receives its handle.
Dispatch(s) ==
    /\ step[s].phase \in {"sending", "unknown"}
    /\ step[s].starts < step[s].attempts
    /\ step' = [step EXCEPT ![s].starts = @ + 1, ![s].location = plan[s]]
    /\ UNCHANGED <<plan, replayed>>

LoseContact(s) ==
    /\ step[s].phase \in {"sending", "tracking"}
    /\ step' = [step EXCEPT ![s].phase = "unknown"]
    /\ UNCHANGED <<plan, replayed>>

\* Positive identification of this attempt, via acknowledgement or lookup.
Identify(s) ==
    /\ step[s].phase \in {"sending", "unknown"}
    /\ step[s].starts = step[s].attempts
    /\ step' = [step EXCEPT ![s].phase = "tracking"]
    /\ UNCHANGED <<plan, replayed>>

Finish(s) ==
    /\ Live(s) > 0
    /\ \/ step' = [step EXCEPT ![s].errors = @ + 1]
       \/ step' = [step EXCEPT ![s].outputs = @ + 1]
    /\ UNCHANGED <<plan, replayed>>

Record(s) ==
    /\ step[s].phase = "tracking"
    /\ Live(s) = 0
    /\ step' = [step EXCEPT ![s].phase =
                  IF step[s].outputs > 0 THEN "done" ELSE "failed"]
    /\ UNCHANGED <<plan, replayed>>

\* Offline history inspection is an observable action independent of attempts.
Replay == /\ replayed' = ~replayed /\ UNCHANGED <<plan, step>>
Next == Replay \/ (\E s \in Steps : Begin(s) \/ Dispatch(s) \/ LoseContact(s)
                                 \/ Identify(s) \/ Finish(s) \/ Record(s))
Spec == Init /\ [][Next]_vars

OneLiveAttempt == \A s \in Steps : Live(s) <= 1
RetryAfterFailure == \A s \in Steps : step[s].attempts <= step[s].errors + 1
OneResult == \A s \in Steps : step[s].outputs <= 1
ResultRecorded == \A s \in Steps : step[s].phase = "done" => step[s].outputs = 1
JoinAfterResults == step["summary"].attempts > 0 =>
                    (\A r \in Reviewers : step[r].phase = "done")
OnSelectedTarget == \A s \in Steps : step[s].starts > 0 => step[s].location = plan[s]
ReplayPreservesWork == [][(replayed' # replayed) => UNCHANGED step]_vars
=============================================================================
