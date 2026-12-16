import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import { open, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { promisify } from "node:util";
import { Client, Connection } from "@temporalio/client";

import { verifyBranchReview } from "./branch-review.mjs";

const exec = promisify(execFile);
const cli = resolve("dist/cli.js");

test("CLI resumes a mixed-target run and replays the saved history offline", { timeout: 240000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "scaffold-integration-"));
  const port = createServer();
  port.listen(0, "127.0.0.1");
  await once(port, "listening");
  const { port: number } = port.address();
  await new Promise(ok => port.close(ok));
  const env = { ...process.env, TEMPORAL_ADDRESS: "127.0.0.1:" + number, TEMPORAL_NAMESPACE: "default", TEMPORAL_TLS: "0" };
  for (const key of ["TEMPORAL_API_KEY", "TEMPORAL_TLS_CERT", "TEMPORAL_TLS_KEY", "TEMPORAL_TLS_CA"]) delete env[key];
  const clients = new Set();
  const log = await open(join(dir, "process.log"), "a");
  function start(bin, args) {
    const child = spawn(bin, args, { env, stdio: ["ignore", log.fd, log.fd] });
    clients.add(child);
    return child;
  }
  async function stop(child, force = false) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill(force ? "SIGKILL" : "SIGTERM");
      await exited;
    }
    clients.delete(child);
  }
  async function command(...args) {
    const { stdout } = await exec(process.execPath, [cli, ...args], { env, timeout: 90000, maxBuffer: 8 * 1024 * 1024 });
    return JSON.parse(stdout.trim().split("\n").at(-1));
  }
  const serverArgs = ["server", "start-dev", "--headless", "--ip", "127.0.0.1", "--port", String(number), "--db-filename", join(dir, "temporal.db")];
  async function serverReady() {
    for (let n = 0; n < 40; n++) {
      try {
        await exec("temporal", ["operator", "cluster", "health", "--address", env.TEMPORAL_ADDRESS, "--client-connect-timeout", "1s"], { env, timeout: 3000 });
        return;
      } catch { await delay(250); }
    }
    throw Error("Temporal failed to become ready");
  }
  try {
    const source = join(dir, "workflow.ts");
    const bundle = join(dir, "workflow.json");
    const input = join(dir, "input.json");
    const repo = join(dir, "example");
    await mkdir(repo);
    await exec("git", ["init", "-q", repo]);
    await writeFile(join(repo, "probe.txt"), "cerulean\n17\n");
    await exec("git", ["-C", repo, "add", "probe.txt"]);
    await exec("git", ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture"]);
    const revision = (await exec("git", ["-C", repo, "rev-parse", "HEAD"])).stdout.trim();
    const native = process.env.SCAFFOLD_TEST_HARNESS ?? process.env.CODEMODE_TEST_HARNESS;
    if (native) assert.ok(["claude", "codex", "opencode", "strands"].includes(native));
    const body = native ? `
      const harness = ${JSON.stringify(native)};
      const [color, number] = await Promise.all([
        run.agent("changes", { workspace, harness, prompt: "Read probe.txt and return the word from the first line.", output: z.string() }),
        run.agent("callers", { workspace, harness, target: "second", prompt: "Read probe.txt and return the integer on its second line.", output: z.number().int() }),
      ]);
      return run.agent("summary", { workspace, harness, input: { color, number }, prompt: "Join the provided color and number with one hyphen. Return that string.", output: z.string() });
    ` : `
      const [a, b] = await Promise.all([
        run.exec("changes", { workspace, argv: ["git", "rev-parse", "HEAD"] }),
        run.exec("callers", { workspace, target: "second", argv: ["git", "rev-parse", "HEAD"] }),
      ]);
      return run.exec("summary", { workspace, argv: ["echo", a.stdout, b.stdout] });
    `;
    await writeFile(input, JSON.stringify({ repo: "example", revision }));
    await writeFile(source, `
      import { workflow, z } from "scaffold";
      export default workflow("integration", z.object({repo: z.string(), revision: z.string()}), async (run, workspace) => {
        ${body}
      });
    `);
    const configs = {};
    for (const target of ["local", "second"]) {
      configs[target] = join(dir, target + ".json");
      const config = { target, state: join(dir, target), repositories: { example: repo }, harnesses: native ? [native] : [] };
      if (native === "strands" && process.env.SCAFFOLD_TEST_STRANDS_ASK) {
        const provider = process.env.SCAFFOLD_TEST_STRANDS_ASK;
        config.strandsAsk = provider === "default" ? {} : { provider };
      }
      if (native === "opencode" && process.env.SCAFFOLD_TEST_OPENCODE_MODEL) {
        const model = /^([^/]+)\/(.+)$/.exec(process.env.SCAFFOLD_TEST_OPENCODE_MODEL);
        assert.ok(model, "SCAFFOLD_TEST_OPENCODE_MODEL must be provider/model");
        config.opencodeModel = { providerID: model[1], id: model[2] };
      }
      await writeFile(configs[target], JSON.stringify(config));
    }
    const built = await command("build", source, bundle);
    let server = start("temporal", serverArgs);
    await serverReady();
    const worker = target => start(process.execPath, [cli, "worker", bundle, "--config", configs[target]]);
    let local = worker("local");
    const { workflowId, runId, digest } = await command("run", bundle, "--input", input, "--target", "local", "--targets", "second");
    assert.equal(digest, built.digest);
    // Leave the second queue unpolled until the first reviewer commits its result.
    let first;
    for (let i = 0; i < (native ? 180 : 40); i++) {
      const entries = await readdir(join(dir, "local")).catch(() => []);
      if (entries.length) {
        const observation = await readFile(join(dir, "local", entries[0], "result.json"), "utf8").catch(() => "");
        if (observation) {
          const result = JSON.parse(observation);
          assert.equal(result.phase, "done", result.error);
          first = entries[0];
          break;
        }
      }
      await delay(500);
    }
    assert.ok(first, "first target did not finish its external command");
    await stop(local, true);
    const offline = await command("inspect", workflowId, "--run", runId);
    assert.equal(offline.status, "RUNNING");
    assert.ok(offline.steps.some(step => step.id === "changes"));
    await stop(server);
    server = start("temporal", serverArgs);
    await serverReady();
    local = worker("local");
    const validConfig = await readFile(configs.second, "utf8");
    await writeFile(configs.second, JSON.stringify({ ...JSON.parse(validConfig), repositories: {} }));
    let second = worker("second");
    const connection = await Connection.connect({ address: env.TEMPORAL_ADDRESS });
    try {
      const handle = new Client({ connection }).workflow.getHandle(workflowId, runId);
      let failed;
      for (let i = 0; i < 120; i++) {
        failed = (await handle.query("inspect")).find(s => s.id === "callers" && s.phase === "failed");
        if (failed) break;
        await delay(500);
      }
      assert.match(failed?.error ?? "", /Unknown repository/);
    } finally {
      await connection.close();
    }
    await stop(second);
    await writeFile(configs.second, validConfig);
    second = worker("second");
    await Promise.all([1, 2].map(() => command("retry", workflowId, "callers", "1", "--run", runId)));
    const output = await command("result", workflowId, "--run", runId);
    if (native) assert.equal(output, "cerulean-17");
    else assert.equal(output.exitCode, 0);
    const status = await command("inspect", workflowId, "--run", runId);
    assert.equal(status.status, "COMPLETED");
    assert.deepEqual(status.steps.map(s => [s.id, s.target, s.attempt, s.phase]), [
      ["changes", "local", 1, "done"], ["callers", "second", 2, "done"],
      ["summary", "local", 1, "done"],
    ]);
    if (!native) assert.equal((await readFile(join(dir, "local", first, "stdout"), "utf8")).trim(), revision);
    if (native === "claude" || native === "codex" || native === "opencode") {
      assert.ok(status.steps.every(step => typeof step.session === "string"));
      assert.equal(new Set(status.steps.map(step => step.session)).size, 3);
    }
    assert.equal((await readdir(join(dir, "local"))).length, 2);
    assert.equal((await readdir(join(dir, "second"))).length, 2);
    const history = join(dir, "history.json");
    await command("history", workflowId, history, "--run", runId);
    await Promise.all([stop(local), stop(second)]);
    if (!native) await verifyBranchReview(dir, cli, env);
    await stop(server);
    assert.equal((await command("replay", bundle, history)).replayed, true);
    const incompatible = join(dir, "incompatible.json");
    await writeFile(source, 'import {workflow,z} from "scaffold"; export default workflow("other", z.unknown(), async () => "early return");');
    await command("build", source, incompatible);
    await assert.rejects(command("replay", incompatible, history), /[Nn]on.?determin|mismatch/i);
  } catch (error) {
    const logs = await readFile(join(dir, "process.log"), "utf8");
    console.error(logs.slice(-6500));
    throw error;
  } finally {
    await Promise.all([...clients].map(child => stop(child, true)));
    await log.close();
    await rm(dir, { recursive: true, force: true });
  }
});
