import { z } from "zod";

export const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/);
export const workspace = z.object({
  repo: name,
  revision: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
});
export const repositoryList = z.array(workspace).refine(
  refs => new Set(refs.map(ref => ref.repo.toLowerCase())).size === refs.length,
  "Repository aliases must be unique, including on case-insensitive filesystems.",
);
const placement = { workspace: workspace.optional(), workspaces: repositoryList.optional() };
function singlePlacement(op: { workspace?: Workspace; workspaces?: Workspace[] }) {
  return op.workspace === undefined || op.workspaces === undefined;
}
export type Workspace = z.infer<typeof workspace>;
export const harness = z.enum(["claude", "codex", "opencode", "strands"]);
export type Harness = z.infer<typeof harness>;
export const agentRef = z.string().min(1);
export const execSpec = z.object({
  kind: z.literal("exec"), ...placement, inWorktree: z.boolean().optional(), argv: z.array(z.string()).min(1),
  agentRef: agentRef.optional(),
  json: z.object({ field: z.string().min(1).optional() }).optional(),
}).refine(singlePlacement, "Use workspace or workspaces.").refine(op => !op.inWorktree || op.workspace, "inWorktree requires a bound workspace");
export const agentSpec = z.object({
  kind: z.literal("agent"), ...placement, harness, prompt: z.string().min(1),
  input: z.json().optional(), skill: name.optional(), schema: z.record(z.string(), z.unknown()),
}).refine(singlePlacement, "Use workspace or workspaces.");
export const operation = z.discriminatedUnion("kind", [execSpec, agentSpec]);
export type Operation = z.infer<typeof operation>;
export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}
export type Phase = "sending" | "running" | "unknown" | "failed" | "done";
export const receipt = z.object({ id: z.string(), status: z.enum(["queued", "picked-up"]) });
export type Receipt = z.infer<typeof receipt>;
export interface Step {
  guidance?: Receipt[];
  kind?: Operation["kind"];
  harness?: Harness;
  id: string;
  attempt: number;
  target: string;
  workspace?: Workspace;
  workspaces?: Workspace[];
  phase: Phase;
  execution?: string;
  session?: string;
  agentRef?: string;
  exitCode?: number;
  error?: string;
}
export interface Observation {
  guidance?: Receipt[];
  phase: Phase;
  result?: unknown;
  session?: string;
  error?: string;
}
export interface Request {
  ns: string;
  run: string;
  id: string;
  attempt: number;
  target: string;
  operation: Operation;
}
export type Attempt = Omit<Request, "operation">;
export interface Activities {
  guide(attempt: Attempt, text: string): Promise<Receipt>;
  launch(request: Request): Promise<string>;
  observe(request: Request): Promise<Observation>;
}
export interface Invocation {
  repositories?: Workspace[];
  input: unknown;
  target: string;
  targets: string[];
  digest: string;
}
export function queue(digest: string, target: string) {
  // Existing workflow histories route activities to this queue prefix.
  return `codemode.${digest}.${name.parse(target)}`;
}
