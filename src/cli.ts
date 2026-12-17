#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Client } from "@temporalio/client";
import { historyToJSON } from "@temporalio/common/proto-utils";
import { DefaultLogger, NativeConnection, Runtime, Worker } from "@temporalio/worker";
import { z } from "zod";
import { prepare, loadBundle } from "./bundle.js";
import { startDevboxWorker } from "./devbox.js";
import { connectionOptions } from "./connection.js";
import { attemptDirectory, connect, createWorker, pinRepositories, repositoryBindings, startDetached, startLocal } from "./local.js";
import { guideStep, inspectRun, listRuns, startRun } from "./runs.js";
import { reviewCommand } from "./review.js";
import { dashboard } from "./dashboard.js";
import { talk } from "./conversation.js";
import { loadConfig, save } from "./storage.js";
import { name } from "./protocol.js";

const opts = {
  help: { type: "boolean", short: "h" },
  directory: { type: "string" }, config: { type: "string" }, input: { type: "string" }, target: { type: "string" },
  base: { type: "string" }, agent: { type: "boolean" }, last: { type: "boolean" }, again: { type: "boolean" },
  detach: { type: "boolean" }, repo: { type: "string", multiple: true }, "no-repo": { type: "boolean" }, provider: { type: "string" }, model: { type: "string" },
  status: { type: "string" }, limit: { type: "string" }, json: { type: "boolean" },
  targets: { type: "string" }, id: { type: "string" }, run: { type: "string" },
} as const;
const { values: options, positionals } = parseArgs({ options: opts, allowPositionals: true });
const [action = process.stdin.isTTY && process.stdout.isTTY ? "tui" : "help", file, extra, generation] = positionals;
function needed(value: string | undefined, label: string) {
  if (!value) throw Error("Missing " + label);
  return value;
}
function print(value: unknown) {
  process.stdout.write(JSON.stringify(value) + "\n");
}
async function main(values = options) {
  if (values.help || action === "help" || !action) {
    console.log([
      "scaffold                          Browse durable workflow runs",
      "scaffold tui [ID] [--run RUN_ID]  Open a run by ID, or use --last for the branch review",
      "scaffold review [--base REF] [--agent --provider NAME] [--last|--again] [--detach] [--json]",
      "scaffold start [EXAMPLE|WORKFLOW.ts] [--repo [NAME=]PATH ... | --no-repo] [--input FILE|-] [--config FILE] [--detach]",
      "scaffold list [--status RUNNING] [--limit N] [--json]",
      "scaffold tui [--config FILE]      Browse runs and act on a step",
      "scaffold talk ID STEP [--config FILE] [--run RUN_ID]",
      "scaffold guide ID STEP MESSAGE       Steer an active agent attempt",
      "scaffold guidance ID STEP            Check pickup of instructions",
      "scaffold logs ID STEP [stdout|stderr] [--config FILE] [--run RUN_ID]",
      "scaffold cancel ID [--run RUN_ID] Request workflow cancellation",
      "",
      "Worker and bundle commands",
      "scaffold build WORKFLOW.ts BUNDLE.json",
      "scaffold worker BUNDLE.json --config TARGET.json",
      "scaffold devbox-worker BOX BUNDLE.json --config TARGET.json --directory REMOTE_DIR",
      "scaffold run BUNDLE.json [--input INPUT.json] [--repo [NAME=]PATH ...] --target NAME [--targets NAME,NAME] [--id ID]",
      "scaffold inspect|result WORKFLOW_ID [--run RUN_ID]",
      "scaffold retry WORKFLOW_ID STEP ATTEMPT [--run RUN_ID]",
      "scaffold history WORKFLOW_ID HISTORY.json [--run RUN_ID]",
      "scaffold replay BUNDLE.json HISTORY.json",
    ].join("\n"));
    return;
  }
  if ((action === "start" || action === "run") && values.input === "-") {
    const input = await json(process.stdin);
    // A detached worker has no stdin. It acknowledges the run after reading this private input.
    const dir = await mkdtemp(join(tmpdir(), "scaffold-input-"));
    try {
      const path = join(dir, "input.json");
      await save(path, input);
      await main({ ...values, input: path });
    } finally { await rm(dir, { recursive: true, force: true }); }
    return;
  }
  if (action === "start") Runtime.install({ logger: new DefaultLogger("WARN") });
  if (action === "start" && values.detach) {
    const args = [file ?? "check-commit"];
    for (const repo of values.repo ?? []) args.push("--repo", repo);
    if (values["no-repo"]) args.push("--no-repo");
    for (const option of ["provider", "model", "config", "input", "targets"] as const) {
      if (values[option] !== undefined) args.push("--" + option, values[option]);
    }
    return print(await startDetached(args));
  }
  if (!["list", "tui", "start", "review"].includes(action)) needed(file, "workflow, bundle or ID");
  if (action === "build") return print(await prepare(file, needed(extra, "bundle destination")));
  if (action === "devbox-worker") return print(await startDevboxWorker(file, needed(extra, "bundle"), needed(values.config, "--config"), needed(values.directory, "--directory")));
  if (action === "replay") {
    const bundle = await loadBundle(file);
    const history = JSON.parse(await readFile(needed(extra, "history file"), "utf8"));
    await Worker.runReplayHistory({ workflowBundle: { code: bundle.code } }, history);
    return print({ replayed: true, digest: bundle.digest });
  }

  const namespace = process.env.TEMPORAL_NAMESPACE ?? "default";
  if (action === "worker") {
    const config = await loadConfig(needed(values.config, "--config"));
    const bundle = await loadBundle(file);
    const connection = await NativeConnection.connect(await connectionOptions());
    try {
      const worker = await createWorker(bundle, config, connection);
      await worker.run();
    } finally {
      await connection.close();
    }
    return;
  }

  const connection = await connect(["start", "tui", "review"].includes(action));
  try {
    const client = new Client({ connection, namespace });
    if (action === "review") {
      if ((values.repo?.length ?? 0) > 1 || values["no-repo"]) throw Error("Branch reviews require one repository.");
      return await reviewCommand(client, { ...values, repo: values.repo?.[0] });
    }
    if (action === "tui") return await dashboard(client, values.config, file, values.run, values.last);
    if (action === "start") return print(await startLocal(client, file ?? "check-commit", values));
    if (action === "list") {
      const runs = await listRuns(client, values.status, Number(values.limit ?? 50));
      if (values.json || !process.stdout.isTTY) return print(runs);
      console.table(runs.map(({ status, title, workflowId, started }) => ({ status, title, workflowId, started })));
      return;
    }
    if (action === "run") {
      const bundle = await loadBundle(file);
      if (values["no-repo"] && values.repo?.length) throw Error("Choose --repo or --no-repo.");
      const repositories = await pinRepositories(await repositoryBindings(values.repo ?? []));
      const input = values.input ? JSON.parse(await readFile(values.input, "utf8")) : undefined;
      return print(await startRun(client, bundle, input, needed(values.target, "--target"), values.targets?.split(",") ?? [], values.id ?? randomUUID(), repositories));
    }
    const handle = client.workflow.getHandle(file, values.run);
    if (action === "inspect") return print(await inspectRun(handle));
    if (action === "cancel") { await handle.cancel(); return print({ cancellationRequested: true }); }
    if (["talk", "logs", "guide", "guidance"].includes(action)) {
      const run = await inspectRun(handle);
      const stepId = needed(extra, "step ID");
      const step = run.steps.find(s => s.id === stepId);
      if (!step) throw Error("No recorded step " + extra + " in " + file);
      if (action === "talk") return await talk(file, step, values.config);
      if (action === "guidance") return print(step.guidance ?? []);
      if (action === "guide") {
        if (run.status !== "RUNNING" || step.phase !== "running") throw Error("Select a running agent attempt.");
        return print(await guideStep(handle, step, needed(generation, "quoted guidance text")));
      }
      const dir = await attemptDirectory(file, step, values.config);
      const stream = z.enum(["stdout", "stderr"]).parse(generation ?? "stdout");
      await pipeline(createReadStream(join(dir, stream)), process.stdout, { end: false });
      return;
    }
    if (action === "result") return print(await handle.result());
    if (action === "retry") {
      const attempt = z.coerce.number().int().positive().parse(needed(generation, "attempt"));
      await handle.signal("retry", name.parse(extra), attempt);
      return print({ signaled: true });
    }
    if (action === "history") {
      const history = await handle.fetchHistory();
      await writeFile(needed(extra, "destination"), historyToJSON(history), { mode: 0o600 });
      return print({ events: history.events?.length });
    }
    throw Error("Unknown command: " + action);
  } finally {
    await connection.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
