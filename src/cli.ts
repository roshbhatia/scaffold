#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Client, Connection } from "@temporalio/client";
import { historyToJSON } from "@temporalio/common/proto-utils";
import { NativeConnection, Worker } from "@temporalio/worker";
import { z } from "zod";
import { prepare, loadBundle } from "./bundle.js";
import { startDevboxWorker } from "./devbox.js";
import { connectionOptions } from "./connection.js";
import { activities } from "./activities.js";
import { loadConfig } from "./storage.js";
import { name, queue, type Invocation } from "./protocol.js";

const opts = {
  help: { type: "boolean", short: "h" },
  directory: { type: "string" }, config: { type: "string" }, input: { type: "string" }, target: { type: "string" },
  targets: { type: "string" }, id: { type: "string" }, run: { type: "string" },
} as const;
const { values, positionals } = parseArgs({ options: opts, allowPositionals: true });
const [action, file, extra, generation] = positionals;
function needed(value: string | undefined, label: string) {
  if (!value) throw Error("Missing " + label);
  return value;
}
function print(value: unknown) {
  process.stdout.write(JSON.stringify(value) + "\n");
}
async function main() {
  if (values.help || action === "help" || !action) {
    console.log([
      "scaffold build WORKFLOW.ts BUNDLE.json",
      "scaffold worker BUNDLE.json --config TARGET.json",
      "scaffold devbox-worker BOX BUNDLE.json --config TARGET.json --directory REMOTE_DIR",
      "scaffold run BUNDLE.json --input INPUT.json --target NAME [--targets NAME,NAME] [--id ID]",
      "scaffold inspect|result WORKFLOW_ID [--run RUN_ID]",
      "scaffold retry WORKFLOW_ID STEP ATTEMPT [--run RUN_ID]",
      "scaffold history WORKFLOW_ID HISTORY.json [--run RUN_ID]",
      "scaffold replay BUNDLE.json HISTORY.json",
    ].join("\n"));
    return;
  }
  needed(file, "workflow, bundle or ID");
  if (action === "build") return print(await prepare(file, needed(extra, "bundle destination")));
  if (action === "devbox-worker") return print(await startDevboxWorker(file, needed(extra, "bundle"), needed(values.config, "--config"), needed(values.directory, "--directory")));
  if (action === "replay") {
    const bundle = await loadBundle(file);
    const history = JSON.parse(await readFile(needed(extra, "history file"), "utf8"));
    await Worker.runReplayHistory({ workflowBundle: { code: bundle.code } }, history);
    return print({ replayed: true, digest: bundle.digest });
  }

  const namespace = process.env.TEMPORAL_NAMESPACE ?? "default";
  const endpoint = await connectionOptions();
  if (action === "worker") {
    const config = await loadConfig(needed(values.config, "--config"));
    const bundle = await loadBundle(file);
    const connection = await NativeConnection.connect(endpoint);
    try {
      const worker = await Worker.create({ connection, namespace,
        taskQueue: queue(bundle.digest, config.target),
        workflowBundle: { code: bundle.code }, activities: activities(config),
      });
      await worker.run();
    } finally {
      await connection.close();
    }
    return;
  }

  const connection = await Connection.connect(endpoint);
  try {
    const client = new Client({ connection, namespace });
    if (action === "run") {
      const bundle = await loadBundle(file);
      const input = JSON.parse(await readFile(needed(values.input, "--input"), "utf8"));
      z.fromJSONSchema(bundle.schema).parse(input);
      const target = name.parse(needed(values.target, "--target"));
      const targets = [target, ...(values.targets?.split(",").map(t => name.parse(t)) ?? [])];
      const invocation: Invocation = { input, target, targets, digest: bundle.digest };
      const handle = await client.workflow.start("execute", {
        workflowId: values.id ?? randomUUID(), workflowIdReusePolicy: "REJECT_DUPLICATE",
        taskQueue: queue(bundle.digest, target), args: [invocation], memo: { "codemode.inspect": 1 },
      });
      return print({ workflowId: handle.workflowId, runId: handle.firstExecutionRunId, digest: bundle.digest });
    }
    const handle = client.workflow.getHandle(file, values.run);
    if (action === "inspect") {
      const description = await handle.describe();
      const memo = description.memo ?? {};
      const steps = memo["codemode.inspect"] === 1
        ? Object.entries(memo).filter(([key]) => key.startsWith("codemode.step."))
            .map(([, value]) => z.object({ index: z.number(), step: z.record(z.string(), z.unknown()) }).parse(value))
            .sort((a, b) => a.index - b.index).map(record => record.step)
        : await handle.query("inspect");
      return print({ workflowId: file, runId: description.runId, status: description.status.name, steps });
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
