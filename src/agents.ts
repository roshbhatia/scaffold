import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { agentSpec } from "./protocol.js";
import { openCode, observeSession } from "./opencode.js";
import type { Config } from "./storage.js";

export class UnknownSubmission extends Error {}

export async function invoke(op: z.infer<typeof agentSpec>, config: Config, cwd: string, signal: AbortSignal, onSession: (id: string) => Promise<void> = async () => {}) {
  const instructions = op.skill ? await readFile(config.skills[op.skill], "utf8") : "";
  const prompt = [instructions, op.prompt, op.input === undefined ? "" : JSON.stringify(op.input)].filter(Boolean).join("\n\n");
  const schema = { type: "object" as const, properties: { value: op.schema }, required: ["value"], additionalProperties: false };
  // A named object also lets providers return top-level arrays and scalars.
  const result = z.object({ value: z.unknown() });
  if (op.harness === "claude") {
    const { query } = await import("@anthropic-ai/claude-agent-sdk");
    const controller = new AbortController();
    signal.addEventListener("abort", () => controller.abort(), { once: true });
    signal.throwIfAborted();
    const stream = query({ prompt, options: {
      cwd, abortController: controller, tools: ["Read", "Grep", "Glob"],
      allowedTools: ["Read", "Grep", "Glob"], maxTurns: 24,
      outputFormat: { type: "json_schema", schema },
    } });
    for await (const message of stream) {
      if (message.type === "system" && message.subtype === "init") await onSession(message.session_id);
      if (message.type !== "result") continue;
      if (message.subtype !== "success" || message.is_error) throw Error("Claude session ended: " + message.subtype);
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
      await delay(1000, undefined, { signal }).catch(error => { throw new UnknownSubmission(String(error)); });
    }
  }
  const { Agent, tool } = await import("@strands-agents/sdk");
  const { AskModel } = await import("./ask-model.js");
  const git = promisify(execFile);
  const options = { cwd, signal, maxBuffer: 256 * 1024 };
  const model = config.strandsAsk && new AskModel(config.strandsAsk.provider, { modelId: config.strandsAsk.model });
  const agent = new Agent({
    model,
    structuredOutputSchema: z.fromJSONSchema(schema),
    tools: [
      tool({
        name: "list_files", description: "List paths in the reviewed Git commit.",
        inputSchema: z.object({}), callback: async () =>
          (await git("git", ["ls-tree", "-r", "--name-only", "HEAD"], options)).stdout,
      }),
      tool({
        name: "read_file", description: "Read a tracked path from the reviewed Git commit.",
        inputSchema: z.object({ path: z.string().min(1) }), callback: async ({ path }) =>
          (await git("git", ["cat-file", "blob", "HEAD:" + path], options)).stdout,
      }),
    ],
  });
  signal.addEventListener("abort", () => agent.cancel(), { once: true });
  signal.throwIfAborted();
  const response = await agent.invoke(prompt, model ? { limits: { turns: 24 } } : undefined);
  return { result: result.parse(response.structuredOutput).value };
}
