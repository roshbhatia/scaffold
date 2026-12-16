import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { activities } from "../dist/activities.js";
import { directory } from "../dist/storage.js";

test("reconciles an accepted launch and retains an unresolved reservation", async t => {
  const state = await mkdtemp(join(tmpdir(), "codemode-activity-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  const config = { target: "local", state, repositories: { example: process.cwd() }, harnesses: [], skills: {}, timeoutMs: 30000 };
  const request = {
    ns: "default", run: "example", id: "changes", target: "local", attempt: 1,
    operation: { kind: "exec", workspace: { repo: "example", revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() }, argv: ["git", "rev-parse", "HEAD"] },
  };
  const a = activities(config);
  // Two callers can receive the same execution reference after losing the first reply.
  const keys = await Promise.all([a.launch(request), a.launch(request)]);
  assert.equal(keys[0], keys[1]);
  let result;
  for (let i = 0; i < 100; i++) {
    result = await a.observe(request);
    if (result.phase === "failed" || result.phase === "done") break;
    await delay(100);
  }
  assert.equal(result.phase, "done", JSON.stringify(result));
  assert.equal((await readFile(join(directory(config, request), "stdout"), "utf8")).trim(), request.operation.workspace.revision);
  const lost = { ...request, id: "lost" };
  await mkdir(directory(config, lost));
  await a.launch(lost);
  assert.equal((await a.observe(lost)).phase, "unknown");
  const missing = { ...request, id: "missing", operation: { ...request.operation, workspace: { ...request.operation.workspace, repo: "absent" } } };
  await a.launch(missing);
  assert.match((await a.observe(missing)).error, /Unknown repository/);
});
