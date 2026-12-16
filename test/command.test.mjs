import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { operation } from "../dist/protocol.js";
import { talk } from "../dist/conversation.js";

const exec = promisify(execFile);
const runner = resolve("dist/runner.js");

test("JSON command records the selected field and leaves full stdout with its worker", async t => {
  const root = await mkdtemp(join(tmpdir(), "scaffold-command-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  async function run(script, json) {
    const dir = await mkdtemp(join(root, "attempt-"));
    const op = { kind: "exec", argv: [process.execPath, "-e", script], json };
    await writeFile(join(dir, "request.json"), JSON.stringify({ op, key: "key", config: { repositories: {}, target: "local", timeoutMs: 10000 } }));
    await exec(process.execPath, [runner, dir]);
    return { observed: JSON.parse(await readFile(join(dir, "result.json"), "utf8")), stdout: await readFile(join(dir, "stdout"), "utf8") };
  }
  const script = 'console.log(JSON.stringify({revision: "abc", messages:["transcript"]}))';
  const { observed, stdout } = await run(script, { field: "revision" });
  assert.deepEqual(observed, { phase: "done", result: "abc" });
  assert.match(stdout, /transcript/);
  assert.deepEqual((await run('console.log("false")', {})).observed, { phase: "done", result: false });
  assert.match((await run(script, { field: "missing" })).observed.error, /Missing JSON field/);
  assert.match((await run('console.log("broken")', {})).observed.error, /invalid JSON/);
  assert.match((await run("process.exit(7)", {})).observed.error, /exited with 7/);
  assert.equal(operation.safeParse({ kind: "exec", argv: ["true"], inWorktree: true }).success, false);
});

test("talk sends an external session ref to the configured opener intact", async t => {
  const dir = await mkdtemp(join(tmpdir(), "scaffold-session-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const output = join(dir, "args");
  await writeFile(join(dir, "custom-opener"), '#!/usr/bin/env node\nrequire("fs").writeFileSync(' + JSON.stringify(output) + ', JSON.stringify(process.argv.slice(2)))', { mode: 0o700 });
  const previous = process.env.SCAFFOLD_SESSION_OPENER;
  t.after(() => {
    if (previous === undefined) delete process.env.SCAFFOLD_SESSION_OPENER;
    else process.env.SCAFFOLD_SESSION_OPENER = previous;
  });
  const ref = "thread with spaces/123";
  assert.ok(operation.safeParse({ kind: "exec", argv: ["true"], agentRef: ref }).success);
  process.env.SCAFFOLD_SESSION_OPENER = join(dir, "missing");
  await assert.rejects(talk("workflow", { agentRef: ref }), /install a session opener/);
  process.env.SCAFFOLD_SESSION_OPENER = join(dir, "custom-opener");
  await talk("workflow", { agentRef: ref });
  assert.deepEqual(JSON.parse(await readFile(output)), [ref]);
});
