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
  const state = await mkdtemp(join(tmpdir(), "scaffold-activity-"));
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

test("observing a lost OpenCode reply reads the original session without sending another prompt", async t => {
  const { createServer } = await import("node:http");
  const { once } = await import("node:events");
  const { writeFile } = await import("node:fs/promises");
  const state = await mkdtemp(join(tmpdir(), "scaffold-reconcile-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  const requests = [];
  let terminal = false;
  const server = createServer((req, res) => {
    requests.push([req.method, req.url]);
    const data = req.url.endsWith("/context")
      ? [
          { type: "assistant", finish: "tool-calls", content: [{ type: "text", text: "Checking the file" }] },
          { type: "assistant", finish: "stop", content: [{ type: "text", text: '{"value":"complete"}' }] },
          { type: "synthetic", text: "You are in Plan mode" },
          { type: "assistant", finish: "stop", content: [{ type: "text", text: "Ready to plan" }] },
        ]
      : { id: "original", outcome: terminal ? "succeeded" : undefined };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(ok => server.close(ok)));
  const config = { target: "local", state, repositories: {}, harnesses: ["opencode"], skills: {}, timeoutMs: 30000, opencodeUrl: "http://127.0.0.1:" + server.address().port };
  const request = { ns: "default", run: "r", id: "review", attempt: 1, target: "local", operation: { kind: "agent", harness: "opencode" } };
  const dir = directory(config, request);
  await mkdir(dir);
  await writeFile(join(dir, "session.json"), JSON.stringify("original"));
  await writeFile(join(dir, "result.json"), JSON.stringify({ phase: "unknown" }));
  const a = activities(config);
  assert.deepEqual(await a.observe(request), { phase: "unknown", session: "original" });
  terminal = true;
  const expected = { phase: "done", session: "original", result: "complete" };
  assert.deepEqual(await a.observe(request), expected);
  assert.deepEqual(await a.observe(request), expected);
  assert.deepEqual(requests, [["GET", "/api/session/original"], ["GET", "/api/session/original"], ["GET", "/api/session/original/context"]]);
});
