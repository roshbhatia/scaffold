import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { Model, type BaseModelConfig, type Message, type ModelStreamEvent, type StreamOptions } from "@strands-agents/sdk";
import { z } from "zod";

const exec = promisify(execFile);
const toolCall = z.object({ tool: z.string(), input: z.record(z.string(), z.json()) });

// Ask owns provider/v1 discovery and model selection. Strands owns tool execution.
export class AskModel extends Model {
  constructor(private provider: string | undefined, private config: BaseModelConfig = {}) {
    super();
  }
  getConfig() { return this.config; }
  updateConfig(config: BaseModelConfig) { this.config = { ...this.config, ...config }; }

  async *stream(messages: Message[], options?: StreamOptions): AsyncIterable<ModelStreamEvent> {
    const choice = options?.toolChoice;
    const required = choice && "tool" in choice ? choice.tool.name : undefined;
    const tools = (options?.toolSpecs ?? []).filter(spec => !required || spec.name === required);
    if (!tools.length) throw Error("The Scaffold Strands agent requires a tool for its structured result");
    const args = ["--quiet", "--schema", "tool:string,input:object"];
    if (this.provider) args.push("--provider", this.provider);
    if (this.config.modelId) args.push("--model", this.config.modelId);
    args.push("--", [
      "Answer the latest user request. Use earlier turns as context. The messages include the results of earlier tool calls.",
      'If those results contain the answer, pick strands_structured_output immediately with input {"value": your answer}.',
      "Only request a repository tool if more information is necessary.",
      'Return exactly {"tool":"name","input":{...}}.',
    ].join(" "));
    const input = JSON.stringify({ system: options?.systemPrompt, messages, tools });
    const child = exec("ask", args, { signal: options?.cancelSignal, maxBuffer: 1024 * 1024 });
    const stdin = child.child.stdin;
    if (!stdin) throw Error("Cannot write the model request to Ask");
    const [{ stdout }] = await Promise.all([
      child,
      pipeline(Readable.from([input]), stdin),
    ]);
    const call = toolCall.parse(JSON.parse(stdout));
    if (!tools.some(spec => spec.name === call.tool)) throw Error("Ask selected an unavailable Strands tool: " + call.tool);
    yield { type: "modelMessageStartEvent", role: "assistant" };
    yield { type: "modelContentBlockStartEvent", start: { type: "toolUseStart", name: call.tool, toolUseId: randomUUID() } };
    yield { type: "modelContentBlockDeltaEvent", delta: { type: "toolUseInputDelta", input: JSON.stringify(call.input) } };
    yield { type: "modelContentBlockStopEvent" };
    yield { type: "modelMessageStopEvent", stopReason: "toolUse" };
  }
}
