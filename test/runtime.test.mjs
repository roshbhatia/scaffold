import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import { open, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = resolve("dist/cli.js");

test("CLI resumes a mixed-target run and replays the saved history offline", { timeout: 240000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "codemode-integration-"));
  const port = createServer();
  port.listen(0, "127.0.0.1");
  await once(port, "listening");
  const { port: number } = port.address();
  await new Promise(ok => port.close(ok));
  const env = { ...process.env, TEMPORAL_ADDRESS: "127.0.0.1:" + number, TEMPORAL_NAMESPACE: "default", TEMPORAL_TLS: "0" };
  delete env.TEMPORAL_API_KEY;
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
    const revision = (await exec("git", ["rev-parse", "HEAD"])).stdout.trim();
    await writeFile(input, JSON.stringify({ repo: "example", revision }));
    await writeFile(source, `
      import { workflow, z } from "codemode";
      export default workflow("integration", z.object({repo: z.string(), revision: z.string()}), async (run, workspace) => {
        const [a,b] = await Promise.all([
          run.exec("changes", { workspace, argv: ["git", "rev-parse", "HEAD"] }),
          run.exec("callers", { workspace, target: "second", argv: ["git", "rev-parse", "HEAD"] }),
        ]);
        return run.exec("summary", { workspace, argv: ["echo", a.stdout, b.stdout] });
      });
    `);
    const configs = {};
    for (const target of ["local", "second"]) {
      configs[target] = join(dir, target + ".json");
      await writeFile(configs[target], JSON.stringify({ target, state: join(dir, target), repositories: { example: process.cwd() } }));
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
    for (let i = 0; i < 40; i++) {
      const entries = await readdir(join(dir, "local")).catch(() => []);
      if (entries.length) {
        const observation = await readFile(join(dir, "local", entries[0], "result.json"), "utf8").catch(() => "");
        if (observation) { first = entries[0]; break; }
      }
      await delay(500);
    }
    assert.ok(first, "first target did not finish its external command");
    await stop(local, true);
    await stop(server);
    server = start("temporal", serverArgs);
    await serverReady();
    local = worker("local");
    const second = worker("second");
    const output = await command("result", workflowId, "--run", runId);
    assert.equal(output.exitCode, 0);
    const status = await command("inspect", workflowId, "--run", runId);
    assert.equal(status.status, "COMPLETED");
    assert.deepEqual(status.steps.map(s => [s.id, s.target, s.attempt, s.phase]), [
      ["changes", "local", 1, "done"], ["callers", "second", 1, "done"], ["summary", "local", 1, "done"],
    ]);
    assert.equal((await readFile(join(dir, "local", first, "stdout"), "utf8")).trim(), revision);
    assert.equal((await readdir(join(dir, "local"))).length, 2);
    assert.equal((await readdir(join(dir, "second"))).length, 1);
    const history = join(dir, "history.json");
    await command("history", workflowId, history, "--run", runId);
    await Promise.all([stop(local), stop(second)]);
    await stop(server);
    assert.equal((await command("replay", bundle, history)).replayed, true);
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
