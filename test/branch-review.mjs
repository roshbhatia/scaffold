import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function verifyBranchReview(dir, cli, env) {
  const repo = join(dir, "review-fixture");
  await mkdir(repo);
  const git = async (...args) => (await exec("git", args, { cwd: repo })).stdout;
  const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, "review", ...args, "--json"],
    { cwd: join(repo, "sub"), env, timeout: 60000 })).stdout);
  await git("init", "-qb", "main");
  await git("config", "user.name", "Fixture");
  await git("config", "user.email", "fixture@example.invalid");
  await git("config", "commit.gpgsign", "false");
  await mkdir(join(repo, "sub"));
  await mkdir(join(repo, ".scaffold"));
  await writeFile(join(repo, ".scaffold", "state"), "local state\n");
  await writeFile(join(repo, "app.txt"), "base\n");
  await writeFile(join(repo, ".gitignore"), "/installed\n/.scaffold/\n");
  await writeFile(join(repo, "scaffold.review.json"), JSON.stringify({ check: ["git", "diff", "--no-index", "installed", "app.txt"] }));
  await git("add", ".");
  await git("commit", "-qm", "base");
  await git("switch", "-qc", "feature");
  await writeFile(join(repo, "app.txt"), "base\nchange \n");
  await git("commit", "-qam", "introduce trailing space");
  await git("commit", "--allow-empty", "-qm", "later commit");
  await writeFile(join(repo, "installed"), "base\nchange\n");
  await assert.rejects(run(), err => {
    assert.equal(err.code, 1);
    const report = JSON.parse(err.stdout);
    assert.equal(report.outcome, "needs-attention");
    assert.match(report.issues.join("\n"), /app.txt:2/);
    return true;
  });
  await writeFile(join(repo, "app.txt"), "fix staged first\n");
  await git("add", "app.txt");
  await writeFile(join(repo, "app.txt"), "base\nchange\n");
  await writeFile(join(repo, "extra.txt"), "new file\n");
  const index = await git("write-tree");
  const before = await git("status", "--porcelain");
  const report = await run("--again");
  assert.equal(report.outcome, "passed");
  assert.equal(report.dirty, true);
  assert.notEqual(report.revision, report.head);
  assert.deepEqual(report.checks.map(check => check.exitCode), [0, 0]);
  assert.equal(await git("status", "--porcelain"), before);
  assert.equal(await git("write-tree"), index);
  assert.equal((await run("--last")).workflowId, report.workflowId);

  const bin = join(dir, "bin");
  await mkdir(bin);
  await writeFile(join(bin, "ask"), `#!/usr/bin/env node
    const args = process.argv.slice(2);
    if (args[0] === "--get-config") console.log("fixture");
    else if (args[0] === "provider") console.log(JSON.stringify([{ checks: [{ status: "ok" }] }]));
    else {
      require("node:fs").readFileSync(0);
      console.log(JSON.stringify({ tool: "strands_structured_output", input: { value: [
        { path: "app.txt", line: 2, finding: "grounded location" },
        { path: "app.txt", line: 1, finding: "unchanged line" },
        { path: "missing.txt", line: 2, finding: "invented path" },
      ] } }));
    }
  `, { mode: 0o700 });
  await assert.rejects(exec(process.execPath, [cli, "review", "--agent", "--json"], {
    cwd: repo, env: { ...env, PATH: bin + ":" + env.PATH, ASK_PROVIDER: "fixture" }, timeout: 60000,
  }), err => {
    assert.equal(err.code, 1);
    const review = JSON.parse(err.stdout);
    assert.equal(review.steps.find(s => s.id === "reviewer").phase, "done");
    assert.match(review.issues.join("\n"), /app.txt:2  grounded location/);
    assert.match(review.issues.join("\n"), /2 finding/);
    assert.doesNotMatch(review.issues.join("\n"), /unchanged line|invented path/);
    return true;
  });
}
