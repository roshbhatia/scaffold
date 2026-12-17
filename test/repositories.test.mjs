import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { pinRepositories, repositoryBindings } from "../dist/local.js";
import { agentSpec, execSpec } from "../dist/protocol.js";

test("binds independent checkout roots and pins their HEADs by alias", async t => {
  const dir = await mkdtemp(join(tmpdir(), "scaffold-repos-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const refs = [];
  for (const alias of ["api", "client"]) {
    const path = join(dir, alias);
    await mkdir(path);
    const git = (...args) => execFileSync("git", ["-C", path, ...args], { encoding: "utf8" }).trim();
    git("init", "-q");
    await writeFile(join(path, "identity"), alias);
    git("add", "identity");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", alias);
    refs.push({ repo: alias, revision: git("rev-parse", "HEAD") });
  }
  const api = join(dir, "api"), client = join(dir, "client");
  assert.deepEqual(await repositoryBindings([]), {});
  assert.deepEqual(Object.keys(await repositoryBindings([api])), ["example"]);
  assert.deepEqual(await pinRepositories(await repositoryBindings([api, client])), refs);
  assert.deepEqual(Object.keys(await repositoryBindings(["server=" + api])), ["server"]);
  await assert.rejects(repositoryBindings(["api=" + api, "API=" + client]), /Duplicate repository alias/);
  const bindings = await repositoryBindings([api, client]);
  // The run pins the old commit even when the bound checkout moves before launch.
  await writeFile(join(api, "identity"), "updated");
  execFileSync("git", ["-C", api, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-qam", "advance HEAD"]);
  const runner = fileURLToPath(new URL("../dist/runner.js", import.meta.url));
  async function runCommand(id, op) {
    const attempt = join(api, id);
    await mkdir(attempt);
    await writeFile(join(attempt, "request.json"), JSON.stringify({ key: id, config: { target: "fixture", repositories: bindings, timeoutMs: 15000 }, op }));
    execFileSync(process.execPath, [runner, attempt]);
    const result = JSON.parse(await readFile(join(attempt, "result.json"), "utf8"));
    assert.equal(result.phase, "done", result.error);
    return result.result;
  }
  const empty = await runCommand("empty", { kind: "exec", argv: ["git", "rev-parse", "--show-toplevel"] });
  assert.notEqual(empty.exitCode, 0);
  const paired = await runCommand("pair", { kind: "exec", workspaces: refs, argv: ["cat", "api/identity", "client/identity"] });
  assert.equal(paired.exitCode, 0);
  assert.equal(await readFile(join(api, "pair", "stdout"), "utf8"), "apiclient");
  const cmd = { kind: "exec", argv: ["pwd"], workspaces: refs };
  assert.ok(execSpec.safeParse(cmd).success);
  assert.equal(execSpec.safeParse({ ...cmd, workspace: refs[0] }).success, false);
  assert.equal(execSpec.safeParse({ ...cmd, inWorktree: true }).success, false);
  assert.equal(execSpec.safeParse({ ...cmd, workspaces: [refs[0], refs[0]] }).success, false);
  const agent = { kind: "agent", harness: "codex", prompt: "Summarize", schema: { type: "string" } };
  assert.ok(agentSpec.safeParse(agent).success);
  assert.ok(agentSpec.safeParse({ ...agent, workspaces: refs }).success);
});
