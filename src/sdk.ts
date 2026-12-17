import { z } from "zod";
import {
  ApplicationFailure, condition, defineQuery, defineSignal, defineUpdate, proxyActivities,
  setHandler, sleep, workflowInfo, isCancellation, upsertMemo,
} from "@temporalio/workflow";
import {
  agentSpec, execSpec, name, queue, type Activities, type ExecResult, type Harness,
  type Receipt, type Invocation, type Observation, type Operation, type Request, type Step, type Workspace,
} from "./protocol.js";

export { z };
export type { ExecResult, Harness, Workspace };
type Placement = { workspace?: Workspace; workspaces?: Workspace[]; target?: string };
interface AgentOptions<S extends z.ZodType> extends Placement {
  harness: Harness;
  prompt: string;
  input?: z.infer<ReturnType<typeof z.json>>;
  skill?: string;
  output: S;
}
interface Command extends Placement {
  agentRef?: string;
  argv: string[];
  inWorktree?: boolean;
}
export interface Run {
  readonly repositories: Workspace[];
  exec(id: string, options: Command): Promise<ExecResult>;
  json<S extends z.ZodType>(id: string, options: Command & { output: S; field?: string }): Promise<z.output<S>>;
  agent<S extends z.ZodType>(id: string, options: AgentOptions<S>): Promise<z.output<S>>;
}
const inspect = defineQuery<Step[]>("inspect");
const guide = defineUpdate<Receipt, [string, number, string]>("guide");
const retry = defineSignal<[string, number]>("retry");

export function workflow<I extends z.ZodType, R>(
  title: string, inputSchema: I, body: (run: Run, input: z.output<I>) => Promise<R>,
) {
  name.parse(title);
  return {
    title, inputSchema,
    async execute(invocation: Invocation): Promise<R> {
      const steps = new Map<string, Step>();
      const requested = new Set<string>();
      setHandler(inspect, () => [...steps.values()]);
      setHandler(guide, async (id, attempt, text) => {
        const step = steps.get(id);
        if (step?.kind !== "agent" || step.phase !== "running" || step.attempt !== attempt)
          throw ApplicationFailure.nonRetryable("Select a running agent attempt.");
        if (step.harness === "codex")
          throw ApplicationFailure.nonRetryable("The Codex SDK cannot steer an active turn. Use talk to fork its thread.");
        const worker = proxyActivities<Activities>({ taskQueue: queue(invocation.digest, step.target),
          scheduleToCloseTimeout: "15 seconds", retry: { maximumAttempts: 1 } });
        const info = workflowInfo();
        return worker.guide({ ns: info.namespace, run: info.runId, id, target: step.target, attempt }, text);
      });
      setHandler(retry, (id, attempt) => {
        const step = steps.get(id);
        if (step?.phase === "failed" && step.attempt === attempt) requested.add(id);
      });

      async function execute<T>(
        id: string, target: string, op: Operation, validate: (value: unknown, step: Step) => T,
      ): Promise<T> {
        name.parse(id);
        if (steps.has(id) || !invocation.targets.includes(target)) {
          throw ApplicationFailure.nonRetryable(`Duplicate step or unconfigured target: ${id} on ${target}`);
        }
        const step: Step = { id, target, workspace: op.workspace, workspaces: op.workspaces, attempt: 1, phase: "sending", kind: op.kind };
        if (op.kind === "agent") step.harness = op.harness;
        else if (op.agentRef) step.agentRef = op.agentRef;
        const index = steps.size;
        steps.set(id, step);
        let published = "";
        function publish() {
          const state = JSON.stringify(step);
          if (state !== published) {
            upsertMemo({ ["codemode.step." + id]: { index, step: { ...step } } });
            published = state;
          }
        }
        publish();
        const { launch } = proxyActivities<Activities>({
          taskQueue: queue(invocation.digest, target), startToCloseTimeout: "2 minutes",
          retry: { maximumAttempts: 1 },
        });
        const { observe } = proxyActivities<Activities>({
          taskQueue: queue(invocation.digest, target), startToCloseTimeout: "30 seconds",
          retry: { maximumAttempts: 3 },
        });
        for (;;) {
          const info = workflowInfo();
          const request: Request = { ns: info.namespace, run: info.runId, id, target, attempt: step.attempt, operation: op };
          try {
            step.execution = await launch(request);
          } catch (error) {
            if (isCancellation(error)) throw error;
            step.phase = "unknown";
          }
          publish();
          let pollDelay = 1000;
          for (;;) {
            let observed: Observation;
            try {
              observed = await observe(request);
            } catch (error) {
              if (isCancellation(error)) throw error;
              observed = { phase: "unknown" };
            }
            step.phase = observed.phase;
            if (observed.guidance) step.guidance = observed.guidance;
            if (observed.session) step.session = observed.session;
            if (observed.phase === "done") {
              try {
                const value = validate(observed.result, step);
                publish();
                return value;
              } catch (error) {
                step.phase = "failed";
                step.error = `Invalid output for ${id}: ${String(error).slice(0, 2000)}`;
                break;
              }
            }
            if (observed.phase === "failed") {
              step.error = observed.error;
              break;
            }
            publish();
            await sleep(pollDelay);
            pollDelay = Math.min(pollDelay * 2, 120000);
          }
          publish();
          await condition(() => requested.has(id));
          requested.delete(id);
          step.attempt++;
          step.phase = "sending";
          delete step.exitCode;
          delete step.guidance;
          delete step.error;
          delete step.execution;
          delete step.session;
          publish();
        }
      }
      const run: Run = {
        repositories: invocation.repositories ?? [],
        exec(id, options) {
          const spec = execSpec.parse({ ...options, kind: "exec" });
          return execute(id, options.target ?? invocation.target, spec, (value, step) => {
            const result = z.object({ exitCode: z.number().int(), stdout: z.string(), stderr: z.string() }).parse(value);
            step.exitCode = result.exitCode;
            return result;
          });
        },
        json(id, { output, field, ...options }) {
          const spec = execSpec.parse({ ...options, kind: "exec", json: { field } });
          return execute(id, options.target ?? invocation.target, spec, value => output.parse(value));
        },
        agent(id, options) {
          const spec = agentSpec.parse({
            ...options, kind: "agent", schema: z.toJSONSchema(options.output),
          });
          return execute(id, options.target ?? invocation.target, spec, value => options.output.parse(value));
        },
      };
      try {
        return await body(run, inputSchema.parse(invocation.input));
      } catch (error) {
        if (isCancellation(error) || error instanceof ApplicationFailure) throw error;
        throw ApplicationFailure.nonRetryable(String(error));
      }
    },
  };
}
