import { setTimeout as delay } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { agentSpec } from "./protocol.js";
import type { Config } from "./storage.js";

export async function invoke(op: z.infer<typeof agentSpec>, config: Config, cwd: string, signal: AbortSignal) {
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
      if (message.type !== "result") continue;
      if (message.subtype !== "success" || message.is_error) throw Error("Claude session ended: " + message.subtype);
      return { result: result.parse(message.structured_output).value, session: message.session_id };
    }
    throw Error("Claude session closed without a result");
  }
  if (op.harness === "opencode") {
    const { OpenCode } = await import("@opencode/client");
    const { Service } = await import("@opencode/client/service");
    const endpoint = config.opencodeUrl ? { url: config.opencodeUrl, auth: undefined } : await Service.discover();
    if (!endpoint) throw Error("Start a target-local OpenCode service or set opencodeUrl");
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
    const session = await client.session.create({
      location: { directory: cwd }, agent: "plan",
    }, { signal });
    const text = prompt + "\nReturn a JSON object matching this schema, without Markdown:\n" + JSON.stringify(schema);
    await client.session.prompt({ sessionID: session.id, text }, { signal });
    for (;;) {
      const info = await client.session.get({ sessionID: session.id }, { signal });
      if (info.outcome === "failed" || info.outcome === "interrupted") throw Error("OpenCode session ended: " + info.outcome);
      if (info.outcome === "succeeded") {
        const messages = await client.session.context({ sessionID: session.id }, { signal });
        const last = messages.filter(m => m.type === "assistant").at(-1);
        const content = last?.content.filter(p => p.type === "text").map(p => p.text).join("");
        return { result: result.parse(JSON.parse(content ?? "")).value, session: session.id };
      }
      await delay(1000, undefined, { signal });
    }
  }
  const { Agent } = await import("@strands-agents/sdk");
  const agent = new Agent({ structuredOutputSchema: z.fromJSONSchema(schema) });
  signal.addEventListener("abort", () => agent.cancel(), { once: true });
  signal.throwIfAborted();
  const response = await agent.invoke(prompt);
  return { result: result.parse(response.structuredOutput).value, session: agent.id };
}
