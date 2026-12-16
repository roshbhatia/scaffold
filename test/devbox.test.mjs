import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const exec = promisify(execFile);
test("devbox deployment stages the runtime and returns the detached worker reference", async t => {
  const dir = await mkdtemp(join(tmpdir(), "codemode-devbox-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fixture = join(dir, "devbox");
  await writeFile(fixture, `#!/usr/bin/env node
    const { appendFileSync, copyFileSync } = require("node:fs");
    const args = process.argv.slice(2);
    appendFileSync(process.env.CALLS, JSON.stringify(args) + "\\n");
    if (args[0] === "upload") copyFileSync(args[3], process.env.ARCHIVE);
    if (args[0] === "exec" && args[1] === "-d") console.log("execution-42");
  `);
  await chmod(fixture, 0o755);
  const config = join(dir, "target.json");
  await writeFile(config, JSON.stringify({ target: "box", state: "/persistent/state", repositories: {} }));
  const bundle = join(dir, "bundle.json");
  const lock = createHash("sha256").update(await readFile("package-lock.json")).digest("hex");
  await writeFile(bundle, JSON.stringify({ title: "transport", schema: {}, lock, code: "exports.execute = async () => 1" }));
  const callsFile = join(dir, "calls");
  const archive = join(dir, "staged.tgz");
  const { stdout } = await exec(process.execPath, [
    resolve("dist/cli.js"), "devbox-worker", "existing-box", bundle, "--config", config,
    "--directory", "/data/workers with spaces",
  ], { env: { ...process.env, PATH: dir + ":" + process.env.PATH, CALLS: callsFile, ARCHIVE: archive } });
  const result = JSON.parse(stdout);
  assert.equal(result.execution, "execution-42");
  const calls = (await readFile(callsFile, "utf8")).trim().split("\n").map(s => JSON.parse(s));
  assert.deepEqual(calls.map(args => args.slice(0, 2)), [["upload", "--mkdir"], ["exec", "existing-box"], ["exec", "-d"]]);
  assert.equal(calls[0].at(-1), result.deployment + "/worker.tar.gz");
  assert.equal(calls[1].at(-1), result.deployment);
  assert.equal(calls[2].at(-1), result.deployment);
  const list = (await exec("tar", ["-tzf", archive])).stdout.trim().split("\n");
  assert.ok(list.includes("dist/cli.js"));
  assert.deepEqual(list.filter(name => !name.startsWith("dist/")).sort(), ["bundle.json", "package-lock.json", "package.json", "target.json"]);
});
