import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { MessageData } from "@strands-agents/sdk";
import { strandsTurn } from "./agents.js";
import { attemptDirectory } from "./local.js";
import { openCode } from "./opencode.js";
import { operation } from "./protocol.js";
import type { RunStep } from "./runs.js";
import { hasCode, save, type Config } from "./storage.js";

export async function talk(workflowId: string, step: RunStep, configPath?: string) {
  if (step.agentRef) {
    const opener = process.env.SCAFFOLD_SESSION_OPENER || "scaffold-open-session";
    try { return await interactive(opener, [step.agentRef]); }
    catch (error) {
      if (hasCode(error, "ENOENT")) throw Error(`Session ${step.agentRef}: install a session opener or set SCAFFOLD_SESSION_OPENER to its executable.`);
      throw error;
    }
  }
  const dir = await attemptDirectory(workflowId, step, configPath);
  const { op: raw, config }: { op: unknown; config: Config } = JSON.parse(await readFile(join(dir, "request.json"), "utf8"));
  const op = operation.parse(raw);
  if (op.kind !== "agent") throw Error("This is a command step. Use logs to read its output.");
  const cwd = join(dir, "workspace");
  if (op.harness === "strands") {
    const chat = join(dir, "follow-up.json");
    let messages: MessageData[];
    try {
      messages = JSON.parse(await readFile(chat, "utf8"));
    } catch (err) {
      if (!hasCode(err, "ENOENT")) throw err;
      try { messages = JSON.parse(await readFile(join(dir, "conversation.json"), "utf8")); }
      catch (err) {
        if (hasCode(err, "ENOENT")) throw Error("No saved Strands conversation. New runs save it when the step finishes.");
        throw err;
      }
    }
    const input = createInterface({ input: process.stdin, output: process.stderr, prompt: "You > " });
    try {
      console.error("Strands follow-up · /exit to return");
      if (process.stdin.isTTY) input.prompt();
      for await (const line of input) {
        if (line.trim() === "/exit") break;
        if (line.trim()) {
          const reply = await strandsTurn(config, cwd, AbortSignal.timeout(config.timeoutMs), line, {
            type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false,
          }, messages, async updated => { await save(chat, updated); messages = updated; }, undefined, op.workspace ? undefined : op.workspaces ?? []);
          console.log(reply.result);
        }
        if (process.stdin.isTTY) input.prompt();
      }
    } finally { input.close(); }
    return;
  }
  if (!step.session) throw Error("The worker has not recorded a native session for this attempt.");
  if (op.harness === "codex") return interactive("codex", ["fork", step.session], cwd);
  const session = op.harness === "opencode" ? (await (await openCode(config)).session.fork({ sessionID: step.session })).id : step.session;
  const args = op.harness === "claude" ? ["--resume", session, "--fork-session"]
    : [...(config.opencodeUrl ? ["--server", config.opencodeUrl] : []), "--session", session];
  return interactive(op.harness, args, cwd);
}

async function interactive(command: string, args: string[], cwd?: string) {
  const child = spawn(command, args, { cwd, stdio: "inherit" });
  await new Promise<void>((ok, fail) => {
    child.once("error", fail);
    child.once("exit", (code, signal) => code === 0 ? ok() : fail(Error(command + " exited with " + (signal ?? code))));
  });
}
