import { spawn, execFile } from "node:child_process";
import { mkdir, open, readFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { invoke, UnknownSubmission } from "./agents.js";
import { pickUpGuidance } from "./guidance.js";
import { operation } from "./protocol.js";
import { hasCode, save, type Config } from "./storage.js";

const dir = process.argv[2];
const run = promisify(execFile);
async function main() {
  const request = JSON.parse(await readFile(join(dir, "request.json"), "utf8"));
  const op = operation.parse(request.op);
  const config: Config = request.config;
  const signal = AbortSignal.timeout(config.timeoutMs);
  const inWorktree = op.kind === "exec" && op.inWorktree;
  let cwd = join(dir, "workspace");
  await save(join(dir, "process.json"), { pid: process.pid });
  if (!op.workspace) {
    await mkdir(cwd, { mode: 0o700 });
    // A private step directory can itself be nested inside the operator's Git checkout.
    process.env.GIT_CEILING_DIRECTORIES = [dir, process.env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter);
  }
  for (const ref of op.workspace ? [op.workspace] : op.workspaces ?? []) {
    const repo = config.repositories[ref.repo];
    if (inWorktree) cwd = repo;
    const checkout = op.workspaces ? join(cwd, ref.repo) : cwd;
    if (!inWorktree) {
      await run("git", ["clone", "--quiet", "--no-checkout", "--no-hardlinks", "--", repo, checkout], { signal });
      await run("git", ["-c", "advice.detachedHead=false", "checkout", "--quiet", "--detach", ref.revision], { cwd: checkout, signal });
    }
    const { stdout } = await run("git", ["rev-parse", "HEAD"], { cwd: checkout, signal });
    if (stdout.trim() !== ref.revision) throw Error("Checkout revision mismatch for " + ref.repo);
  }
  if (op.kind === "agent") {
    process.chdir(cwd);
    const output = await invoke(op, config, cwd, signal, id => save(join(dir, "session.json"), id),
      messages => save(join(dir, "conversation.json"), messages), () => pickUpGuidance(dir));
    if (Buffer.byteLength(JSON.stringify(output)) > 256 * 1024) throw Error("Agent output exceeds 256 KiB");
    return { phase: "done", ...output };
  }

  const out = await open(join(dir, "stdout"), "wx", 0o600);
  const err = await open(join(dir, "stderr"), "wx", 0o600);
  try {
    const child = spawn(op.argv[0], op.argv.slice(1), { cwd, stdio: ["ignore", out.fd, err.fd], signal, killSignal: "SIGKILL" });
    const exitCode = await new Promise<number>((ok, fail) => {
      child.once("error", fail);
      child.once("close", (code, reason) => code === null ? fail(Error("Command terminated by " + reason)) : ok(code));
    }).catch(async error => {
      if (!inWorktree || (!hasCode(error, "ENOENT") && !hasCode(error, "EACCES"))) throw error;
      await err.writeFile(String(error) + "\n");
      return hasCode(error, "ENOENT") ? 127 : 126;
    });
    if (op.json) {
      if (exitCode !== 0) throw Error(op.argv[0] + " exited with " + exitCode + ". See step logs.");
      if ((await out.stat()).size > 1024 * 1024) throw Error("JSON stdout exceeds 1 MiB. Narrow the command output.");
      let value: unknown;
      try { value = JSON.parse(await readFile(join(dir, "stdout"), "utf8")); }
      catch { throw Error(op.argv[0] + " returned invalid JSON. See step logs."); }
      const field = op.json.field;
      if (field !== undefined) {
        if (!value || typeof value !== "object" || !Object.hasOwn(value, field)) throw Error("Missing JSON field " + field);
        value = Reflect.get(value, field);
      }
      if (Buffer.byteLength(JSON.stringify(value)) > 256 * 1024) throw Error("JSON result exceeds 256 KiB. Select a smaller field.");
      return { phase: "done", result: value };
    }
    const base = `${config.target}/${request.key}/`;
    return { phase: "done", result: { exitCode, stdout: base + "stdout", stderr: base + "stderr" } };
  } finally {
    await Promise.all([out.close(), err.close()]);
  }
}
try {
  await save(join(dir, "result.json"), await main());
} catch (error) {
  await save(join(dir, "result.json"), { phase: error instanceof UnknownSubmission ? "unknown" : "failed", error: String(error).slice(0, 2000) });
}
