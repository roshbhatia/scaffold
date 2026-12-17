import { z } from "zod";
import type { Client, WorkflowHandle } from "@temporalio/client";
import { agentRef, harness, name, queue, receipt, repositoryList, workspace, type Workspace } from "./protocol.js";
import type { loadBundle } from "./bundle.js";

const stepSchema = z.object({
  guidance: z.array(receipt).optional(),
  kind: z.enum(["exec", "agent"]).optional(), harness: harness.optional(),
  id: name, attempt: z.number().int().positive(), target: name, workspace: workspace.optional(), workspaces: repositoryList.optional(),
  phase: z.enum(["sending", "running", "unknown", "failed", "done"]),
  exitCode: z.number().int().optional(), agentRef: agentRef.optional(), execution: z.string().optional(), session: z.string().optional(), error: z.string().optional(),
}).passthrough();
export type RunStep = z.infer<typeof stepSchema>;
export const statuses = ["RUNNING", "COMPLETED", "FAILED", "CANCELLED", "TERMINATED", "TIMED_OUT", "CONTINUED_AS_NEW", "PAUSED"] as const;

export async function startRun(client: Client, bundle: Awaited<ReturnType<typeof loadBundle>>, input: unknown, target: string, targets: string[], workflowId: string, repositories: Workspace[] = []) {
  const schema = z.fromJSONSchema(bundle.schema);
  if (input === undefined) {
    const pin = repositories.length === 1 ? repositories[0] : repositories.find(ref => ref.repo === "example");
    input = pin && schema.safeParse(pin).success ? pin : {};
  }
  schema.parse(input);
  name.parse(target);
  const handle = await client.workflow.start("execute", {
    workflowId, workflowIdReusePolicy: "REJECT_DUPLICATE", taskQueue: queue(bundle.digest, target),
    args: [{ input, repositories, target, targets: [target, ...targets.map(t => name.parse(t))], digest: bundle.digest }],
    memo: { "codemode.inspect": 1, "scaffold.title": bundle.title, "scaffold.repositories": repositories },
  });
  return { workflowId, runId: handle.firstExecutionRunId, digest: bundle.digest };
}

export async function listRuns(client: Client, status?: string, limit = 50) {
  const count = z.number().int().min(1).max(1000).parse(limit);
  let query = "WorkflowType = 'execute' AND TaskQueue STARTS_WITH 'codemode.'";
  if (status) {
    const state = z.enum(statuses).parse(status.toUpperCase());
    const value = state === "CANCELLED" ? "Canceled" : state.split("_").map(part => part[0] + part.slice(1).toLowerCase()).join("");
    query += " AND ExecutionStatus = '" + value + "'";
  }
  const runs = [];
  for await (const item of client.workflow.list({ query, pageSize: Math.min(count, 100) })) {
    runs.push({ workflowId: item.workflowId, runId: item.runId, status: item.status.name,
      title: String(item.memo?.["scaffold.title"] ?? item.workflowId), started: item.startTime.toISOString() });
    if (runs.length === count) break;
  }
  return runs;
}
export type RunRow = Awaited<ReturnType<typeof listRuns>>[number];

export async function inspectRun(handle: WorkflowHandle) {
  const description = await handle.describe();
  const memo = description.memo ?? {};
  const steps = memo["codemode.inspect"] === 1
    ? Object.entries(memo).filter(([key]) => key.startsWith("codemode.step."))
      .map(([, value]) => z.object({ index: z.number(), step: stepSchema }).parse(value))
      .sort((a, b) => a.index - b.index).map(record => record.step)
    : z.array(stepSchema).parse(await handle.query("inspect"));
  const repositories = z.array(workspace).parse(memo["scaffold.repositories"] ?? []);
  for (const step of steps) {
    for (const ref of step.workspace ? [step.workspace] : step.workspaces ?? []) {
      if (!repositories.some(pin => pin.repo === ref.repo && pin.revision === ref.revision)) repositories.push(ref);
    }
  }
  return { workflowId: description.workflowId, runId: description.runId, title: String(memo["scaffold.title"] ?? description.workflowId), status: description.status.name, repositories, steps };
}

export async function guideStep(handle: WorkflowHandle, step: RunStep, text: string) {
  if (step.kind !== "agent" || step.phase !== "running") throw Error("Select a running agent step from a guidance-enabled bundle.");
  return handle.executeUpdate("guide", { args: [step.id, step.attempt, z.string().trim().min(1).max(8192).parse(text)] });
}
