import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import type { MessageData } from "@strands-agents/sdk";
import { z } from "zod";
import type { agentSpec, Workspace } from "./protocol.js";
import { openCode, observeSession } from "./opencode.js";
import type { Config } from "./storage.js";

export class UnknownSubmission extends Error {}

export async function invoke(op: z.infer<typeof agentSpec>, config: Config, cwd: string, signal: AbortSignal, onSession: (id: string) => Promise<void> = async () => {}, onMessages?: (messages: MessageData[]) => Promise<void>, guidance?: () => Promise<string>) {
  const instructions = op.skill ? await readFile(config.skills[op.skill], "utf8") : "";
  const prompt = [instructions, op.prompt, op.input === undefined ? "" : JSON.stringify(op.input)].filter(Boolean).join("\n\n");
  const schema = { type: "object" as const, properties: { value: op.schema }, required: ["value"], additionalProperties: false };
  // A named object also lets providers return top-level arrays and scalars.
  const result = z.object({ value: z.unknown() });
  if (op.harness === "codex") {
    const { Codex } = await import("@openai/codex-sdk");
    const thread = new Codex({ codexPathOverride: "codex" }).startThread({
      workingDirectory: cwd, skipGitRepoCheck: !op.workspace, sandboxMode: "read-only", approvalPolicy: "never", threadSource: "scaffold",
    });
    const { events } = await thread.runStreamed(prompt, { outputSchema: schema, signal });
    let answer: string | undefined;
    let session: string | undefined;
    let failure: string | undefined;
    let completed = false;
    try {
      for await (const event of events) {
        if (event.type === "thread.started") {
          session = event.thread_id;
          await onSession(session);
        }
        if (event.type === "item.completed" && event.item.type === "agent_message") answer = event.item.text;
        if (event.type === "turn.failed") failure = event.error.message;
        if (event.type === "turn.completed") completed = true;
      }
    } catch (error) {
      if (failure) throw Error(failure);
      if (session && !completed) throw new UnknownSubmission(String(error));
      throw error;
    }
    if (failure) throw Error(failure);
    if (!completed) throw new UnknownSubmission("Codex stream closed before a completed turn was recorded.");
    if (!session || !answer) throw Error("Codex completed without a thread ID or a final response.");
    return { result: result.parse(JSON.parse(answer)).value, session };
  }
  if (op.harness === "claude") {
    const { query } = await import("@anthropic-ai/claude-agent-sdk");
    const controller = new AbortController();
    signal.addEventListener("abort", () => controller.abort(), { once: true });
    signal.throwIfAborted();
    const stream = query({ prompt, options: {
      hooks: guidance ? {
        PostToolUse: [{ hooks: [async () => ({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: await guidance() } })] }],
        Stop: [{ hooks: [async () => {
          const text = await guidance();
          return text ? { hookSpecificOutput: { hookEventName: "Stop", additionalContext: text } } : {};
        }] }],
      } : undefined,
      cwd, abortController: controller, tools: ["Read", "Grep", "Glob"],
      allowedTools: ["Read", "Grep", "Glob"], maxTurns: 24,
      outputFormat: { type: "json_schema", schema },
    } });
    for await (const message of stream) {
      if (message.type === "system" && message.subtype === "init") await onSession(message.session_id);
      if (message.type !== "result") continue;
      if (message.subtype !== "success") throw Error("Claude session ended: " + (message.errors.join("; ") || message.subtype));
      if (message.is_error) throw Error("Claude session failed: " + message.result);
      return { result: result.parse(message.structured_output).value, session: message.session_id };
    }
    throw Error("Claude session closed without a result");
  }
  if (op.harness === "opencode") {
    const client = await openCode(config);
    const session = await client.session.create({
      location: { directory: cwd }, agent: "plan", model: config.opencodeModel,
    }, { signal });
    await onSession(session.id);
    const text = prompt + "\nReturn a JSON object matching this schema, without Markdown:\n" + JSON.stringify(schema);
    // A transport failure can arrive after the server accepted this prompt.
    try {
      await client.session.prompt({ sessionID: session.id, text }, { signal });
    } catch (error) {
      throw new UnknownSubmission(String(error));
    }
    for (;;) {
      const observation = await observeSession(client, session.id, signal).catch(error => {
        throw new UnknownSubmission(String(error));
      });
      if (observation.phase === "failed") throw Error(observation.error);
      if (observation.phase === "done") return { result: observation.result, session: session.id };
      const instruction = await guidance?.();
      if (instruction) {
        try { await client.session.synthetic({ sessionID: session.id, text: instruction, delivery: "steer", resume: false }, { signal }); }
        catch (error) { throw new UnknownSubmission(String(error)); }
      }
      await delay(1000, undefined, { signal }).catch(error => { throw new UnknownSubmission(String(error)); });
    }
  }
  return strandsTurn(config, cwd, signal, prompt, schema, [], onMessages, guidance, op.workspace ? undefined : op.workspaces ?? []);
}

export async function strandsTurn(config: Config, cwd: string, signal: AbortSignal, prompt: string,
  schema: Record<string, unknown>, messages: MessageData[], onMessages?: (messages: MessageData[]) => Promise<void>, guidance?: () => Promise<string>, workspaces?: Workspace[]) {
  const { Agent, tool, InterventionHandler, InterventionActions } = await import("@strands-agents/sdk");
  const { AskModel } = await import("./ask-model.js");
  const git = promisify(execFile);
  const selector = workspaces?.length ? { repo: z.enum(workspaces.map(ref => ref.repo)) } : {};
  const options = (repo: unknown) => ({
    cwd: selector.repo ? join(cwd, selector.repo.parse(repo)) : cwd, signal, maxBuffer: 256 * 1024,
  });
  const model = config.strandsAsk && new AskModel(config.strandsAsk.provider, { modelId: config.strandsAsk.model });
  const agent = new Agent({
    model, messages, printer: false,
    interventions: guidance ? [new class extends InterventionHandler {
      readonly name = "operator";
      async beforeModelCall() {
        const text = await guidance?.();
        return text ? InterventionActions.guide(text) : InterventionActions.proceed();
      }
    }()] : [],
    structuredOutputSchema: z.fromJSONSchema(schema),
    tools: workspaces?.length === 0 ? [] : [
      tool({
        name: "git_diff", description: "Show changes from a base commit to HEAD. Set namesOnly to list changed files, or path to inspect one file.",
        inputSchema: z.object({ ...selector, base: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/), namesOnly: z.boolean().optional(), path: z.string().optional() }),
        callback: async ({ repo, base, namesOnly, path }) => (await git("git", ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv",
          ...(namesOnly ? ["--name-status"] : []), base, "HEAD", "--", ...(path ? [path] : [])], options(repo))).stdout,
      }),
      tool({
        name: "list_files", description: "List paths in the reviewed Git commit.",
        inputSchema: z.object(selector), callback: async ({ repo }) =>
          (await git("git", ["ls-tree", "-r", "--name-only", "HEAD"], options(repo))).stdout,
      }),
      tool({
        name: "read_file", description: "Read a tracked path from the reviewed Git commit.",
        inputSchema: z.object({ ...selector, path: z.string().min(1) }), callback: async ({ repo, path }) =>
          (await git("git", ["cat-file", "blob", "HEAD:" + path], options(repo))).stdout,
      }),
    ],
  });
  signal.addEventListener("abort", () => agent.cancel(), { once: true });
  signal.throwIfAborted();
  const response = await agent.invoke(prompt, model ? { limits: { turns: 24 } } : undefined);
  const value = z.object({ value: z.unknown() }).parse(response.structuredOutput).value;
  await onMessages?.(agent.messages.map(message => message.toJSON()));
  return { result: value };
}
