import { execFile, fork, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import { Client, Connection } from "@temporalio/client";
import { NativeConnection, Worker } from "@temporalio/worker";
import { activities } from "./activities.js";
import { prepare, loadBundle } from "./bundle.js";
import { connectionOptions } from "./connection.js";
import { name, queue, repositoryList } from "./protocol.js";
import { startRun } from "./runs.js";
import { hasCode, loadConfig, save } from "./storage.js";

const git = promisify(execFile);
export const root = fileURLToPath(new URL("../", import.meta.url));
export const localState = resolve(process.env.SCAFFOLD_HOME ?? ".scaffold");
const examples = ["check-commit", "package-info", "review", "verify-chart-update"];

export async function connect(startLocalServer: boolean) {
  const options = await connectionOptions();
  if (!startLocalServer || process.env.TEMPORAL_ADDRESS || process.env.TEMPORAL_NAMESPACE || options.tls) return Connection.connect(options);
  try {
    return await Connection.connect({ ...options, connectTimeout: "1s" });
  } catch (initialError) {
    const reuse = process.env.SCAFFOLD_HOME || await stat(join(localState, "temporal.db")).catch(() => undefined);
    const serverDir = reuse ? localState : join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "scaffold");
    await mkdir(serverDir, { recursive: true, mode: 0o700 });
    const log = join(serverDir, "temporal.log");
    const fd = await open(log, "a", 0o600);
    try {
      const child = spawn("temporal", ["server", "start-dev", "--ip", "127.0.0.1", "--db-filename", join(serverDir, "temporal.db")],
        { detached: true, stdio: ["ignore", fd.fd, fd.fd] });
      let failure: Error | undefined;
      child.on("error", err => { failure = err; });
      child.unref();
      for (let i = 0; i < 20; i++) {
        await delay(250);
        if (failure) throw failure;
        try { return await Connection.connect({ ...options, connectTimeout: "400ms" }); } catch {}
        if (child.exitCode !== null) break;
      }
      throw Error("Could not reach local Temporal. See " + log, { cause: initialError });
    } finally { await fd.close(); }
  }
}

export async function createWorker(bundle: Awaited<ReturnType<typeof loadBundle>>, config: Awaited<ReturnType<typeof loadConfig>>, connection: NativeConnection) {
  return Worker.create({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
    taskQueue: queue(bundle.digest, config.target), workflowBundle: { code: bundle.code }, activities: activities(config) });
}

export async function repositoryBindings(specs: string[], discoverCurrent = false): Promise<Record<string, string>> {
  if (!specs.length) {
    if (!discoverCurrent) return {};
    const root = await git("git", ["rev-parse", "--show-toplevel"], { env: { ...process.env, LC_ALL: "C" } }).catch(error => {
      if (String(error.stderr).includes("not a git repository")) return undefined;
      throw error;
    });
    return root ? { example: root.stdout.replace(/\n$/, "") } : {};
  }
  const bindings: [string, string][] = [];
  for (const spec of specs) {
    const named = /^([a-zA-Z0-9][a-zA-Z0-9_.-]*)=(.*)$/s.exec(spec);
    const path = named ? named[2] : spec;
    if (!path) throw Error("Supply a checkout path for --repo.");
    const root = (await git("git", ["-C", resolve(path), "rev-parse", "--show-toplevel"])).stdout.replace(/\n$/, "");
    const alias = name.parse(named?.[1] ?? (specs.length === 1 ? "example" : basename(root)));
    if (bindings.some(([existing]) => existing.toLowerCase() === alias.toLowerCase())) throw Error("Duplicate repository alias: " + alias);
    bindings.push([alias, root]);
  }
  return Object.fromEntries(bindings);
}

export async function pinRepositories(bindings: Record<string, string>) {
  return repositoryList.parse(await Promise.all(Object.entries(bindings).map(async ([repo, path]) => ({
    repo, revision: (await git("git", ["-C", path, "rev-parse", "--verify", "HEAD^{commit}"])).stdout.trim(),
  }))));
}

export async function startLocal(client: Client, source: string, options: {
  config?: string; input?: string; repo?: string[]; "no-repo"?: boolean; provider?: string; model?: string; targets?: string;
}) {
  if (options.repo?.length && options["no-repo"]) throw Error("Choose --repo or --no-repo.");
  if (options.config && (options.repo?.length || options["no-repo"] || options.provider || options.model)) throw Error("Set repository bindings and model selection in --config.");
  let path = examples.includes(source) ? join(root, "examples", source, "workflow.ts") : resolve(source);
  if ((await stat(path)).isDirectory()) path = join(path, "workflow.ts");
  const workflowId = randomUUID();
  const dir = join(localState, "runs", workflowId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const configPath = resolve(options.config ?? join(dir, "worker.json"));
  if (!options.config) {
    const repositories = await repositoryBindings(options.repo ?? [], !options["no-repo"]);
    await save(configPath, { target: "local-" + workflowId.slice(0, 8), state: join(dir, "state"), repositories,
      harnesses: ["strands", "codex"], strandsAsk: { provider: options.provider, model: options.model } });
  }
  const config = await loadConfig(configPath);
  if (options.config) await save(join(dir, "worker.json"), config);
  const repositories = await pinRepositories(config.repositories);
  const input = options.input ? JSON.parse(await readFile(options.input, "utf8")) : undefined;
  const bundlePath = join(dir, "bundle.json");
  await prepare(path, bundlePath);
  const bundle = await loadBundle(bundlePath);
  const native = await NativeConnection.connect(await connectionOptions());
  try {
    const worker = await createWorker(bundle, config, native);
    return await worker.runUntil(async () => {
      const run = await startRun(client, bundle, input, config.target, options.targets?.split(",") ?? [], workflowId, repositories);
      process.send?.(run);
      console.error(`${bundle.title}  ${run.workflowId}\nWorker configuration: ${configPath}\nOpen scaffold tui ${run.workflowId} to follow the run.`);
      return client.workflow.getHandle(run.workflowId, run.runId).result();
    });
  } finally { await native.close(); }
}

export async function attemptDirectory(workflowId: string, step: { target: string; execution?: string }, configPath?: string) {
  if (!step.execution || !/^[0-9a-f]{64}$/.test(step.execution)) throw Error("This step has no recorded execution yet.");
  const auto = /^[a-f0-9-]{36}$/.test(workflowId) ? join(localState, "runs", workflowId, "worker.json") : undefined;
  let path = configPath ?? auto ?? join(localState, "local.json");
  if (!configPath && auto && !(await stat(auto).catch(() => undefined))) {
    const dir = await git("git", ["rev-parse", "--absolute-git-dir"]).catch(() => undefined);
    const worker = dir && join(dir.stdout.trim(), "scaffold", "runs", workflowId, "worker.json");
    path = worker && await stat(worker).catch(() => undefined) ? worker : join(localState, "local.json");
  }
  try {
    const config = await loadConfig(path);
    if (config.target !== step.target) throw Error("Select the worker configuration for target " + step.target + " with --config.");
    return join(config.state, step.execution);
  } catch (err) {
    if (hasCode(err, "ENOENT")) throw Error("Run this on target " + step.target + " with --config pointing to its worker configuration.");
    throw err;
  }
}

// The worker keeps its own terminal-independent lifetime once Temporal accepts the run.
export async function startDetached(args: string[], stateDir = localState) {
  const dir = join(stateDir, "logs");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const log = join(dir, randomUUID() + ".log");
  const fd = await open(log, "wx", 0o600);
  try {
    const child = fork(fileURLToPath(new URL("./cli.js", import.meta.url)), ["start", ...args], {
      detached: true, env: { ...process.env, SCAFFOLD_HOME: stateDir }, stdio: ["ignore", fd.fd, fd.fd, "ipc"],
    });
    return await new Promise<{ workflowId: string; runId: string }>((ok, fail) => {
      child.once("error", fail);
      child.once("exit", code => fail(Error("Worker exited (" + code + "). See " + log)));
      child.once("message", message => {
        const run = z.object({ workflowId: z.string(), runId: z.string() }).safeParse(message);
        child.disconnect(); child.unref();
        if (run.success) ok(run.data);
        else fail(Error("Missing workflow reference. See " + log));
      });
    });
  } finally { await fd.close(); }
}
