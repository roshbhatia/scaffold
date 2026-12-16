import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { invoke, UnknownSubmission } from "../dist/agents.js";

test("Codex preserves a thread on lost output and distinguishes a confirmed turn failure", async t => {
  const dir = await mkdtemp(join(tmpdir(), "scaffold-codex-"));
  const previous = process.env.PATH;
  t.after(async () => { process.env.PATH = previous; await rm(dir, { recursive: true, force: true }); });
  process.env.PATH = dir + ":" + previous;
  const op = { kind: "agent", harness: "codex", prompt: "Read the fixture.", schema: { type: "string" } };
  for (const confirmed of [false, true]) {
    const events = [{ type: "thread.started", thread_id: "fixture-thread" }];
    if (confirmed) events.push({ type: "turn.failed", error: { message: "Model unavailable" } });
    await writeFile(join(dir, "codex"), "#!/bin/sh\ncat >/dev/null\ncat <<'EVENTS'\n" +
      events.map(event => JSON.stringify(event)).join("\n") + "\nEVENTS\nexit 1\n", { mode: 0o755 });
    const sessions = [];
    await assert.rejects(invoke(op, { skills: {} }, dir, AbortSignal.timeout(5000), async id => sessions.push(id)),
      confirmed ? /Model unavailable/ : UnknownSubmission);
    assert.deepEqual(sessions, ["fixture-thread"]);
  }
});
