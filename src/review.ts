import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, open, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { Client } from "@temporalio/client";
import { z } from "zod";
import { attemptDirectory, root, startDetached } from "./local.js";
import { name } from "./protocol.js";
import { inspectRun } from "./runs.js";
import { hasCode, save } from "./storage.js";

const exec = promisify(execFile);
const configSchema = z.object({
  base: z.string().min(1).optional(),
  check: z.array(z.string()).min(1).optional(),
  provider: name.optional(), model: z.string().min(1).optional(),
}).strict();
const receiptSchema = z.object({
  workflowId: z.string(), runId: z.string(), configPath: z.string(),
  repo: z.string(), branch: z.string(), base: z.string(), mergeBase: z.string(), head: z.string(),
  revision: z.string(), dirty: z.boolean(), agent: z.boolean(), provider: z.string().optional(), model: z.string().optional(),
});
type Receipt = z.infer<typeof receiptSchema>;
const resultSchema = z.object({
  checks: z.array(z.object({ id: z.string(), argv: z.array(z.string()), exitCode: z.number() })),
  unverified: z.number().int().nonnegative().optional(),
  findings: z.array(z.object({ path: z.string(), line: z.number(), finding: z.string() })),
});
async function git(cwd: string, args: string[], env = process.env) {
  return (await exec("git", ["--no-optional-locks", ...args], { cwd, env, maxBuffer: 16 * 1024 * 1024 })).stdout.trimEnd();
}
async function ref(cwd: string, name: string) {
  try { return await git(cwd, ["rev-parse", "--verify", "--end-of-options", name + "^{commit}"]); }
  catch { return undefined; }
}
export async function worktree(path = ".") {
  const repo = await git(path, ["rev-parse", "--show-toplevel"]);
  const head = await git(repo, ["rev-parse", "--verify", "HEAD"]);
  const branch = await git(repo, ["branch", "--show-current"]) || "HEAD@" + head.slice(0, 12);
  const state = join(await git(repo, ["rev-parse", "--absolute-git-dir"]), "scaffold");
  const key = createHash("sha256").update(JSON.stringify([branch, process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233", process.env.TEMPORAL_NAMESPACE ?? "default"])).digest("hex");
  return { repo, head, branch, state, pointer: join(state, "review-" + key + ".json") };
}
type Worktree = Awaited<ReturnType<typeof worktree>>;
function receiptPath(tree: Worktree, id: string) { return join(tree.state, "runs", id, "review.json"); }
export async function lastReview(tree: Worktree, id?: string) {
  if (id && !z.uuid().safeParse(id).success) return null;
  try { return receiptSchema.parse(JSON.parse(await readFile(id ? receiptPath(tree, id) : tree.pointer, "utf8"))); }
  catch (error) { if (hasCode(error, "ENOENT")) return null; throw error; }
}
async function baseRef(tree: Worktree, explicit?: string) {
  if (explicit) {
    if (!await ref(tree.repo, explicit)) throw Error("Unknown base ref " + explicit + ". Use a local branch, remote-tracking ref or commit.");
    return explicit;
  }
  const remote = await git(tree.repo, ["config", "--get", "branch." + tree.branch + ".remote"]).catch(() => "origin");
  const remoteHead = await git(tree.repo, ["symbolic-ref", "--short", "refs/remotes/" + remote + "/HEAD"]).catch(() => "");
  for (const candidate of [remoteHead, remote + "/main", remote + "/master", "main", "master"]) {
    if (candidate && await ref(tree.repo, candidate)) return candidate;
  }
  throw Error("Cannot determine the branch base. Pass --base REF or set base in scaffold.review.json.");
}
// A wildcard prefix keeps git add from treating an ignored .scaffold directory as an explicitly named path.
const paths = [".", ":(exclude,top,glob)[.]scaffold/**"];
async function snapshot(tree: Worktree, dir: string) {
  const status = await git(tree.repo, ["status", "--porcelain=v2", "--untracked-files=normal", "--", ...paths]);
  if (!status) return { repo: tree.repo, revision: tree.head, dirty: false };
  if (/^u /m.test(status)) throw Error("Resolve Git conflicts before reviewing.");
  if (/^[12] .. S.[MU][.U]|^[12] .. S..U/m.test(status)) throw Error("Commit changes inside modified submodules before reviewing.");
  const bare = join(dir, "snapshot.git");
  await git(tree.repo, ["clone", "--bare", "--shared", "--quiet", "--", tree.repo, bare]);
  const index = join(dir, "index");
  await copyFile(await git(tree.repo, ["rev-parse", "--path-format=absolute", "--git-path", "index"]), index);
  const env = { ...process.env, GIT_INDEX_FILE: index, GIT_OBJECT_DIRECTORY: join(bare, "objects"),
    GIT_AUTHOR_NAME: "Scaffold", GIT_COMMITTER_NAME: "Scaffold",
    GIT_AUTHOR_EMAIL: "review@localhost", GIT_COMMITTER_EMAIL: "review@localhost" };
  await git(tree.repo, ["-c", "core.splitIndex=false", "add", "-A", "--", ...paths], env);
  const treeId = await git(tree.repo, ["write-tree"], env);
  const revision = await git(tree.repo, ["-c", "commit.gpgSign=false", "commit-tree", treeId, "-p", tree.head, "-m", "Scaffold review snapshot"], env);
  await git(bare, ["update-ref", "refs/heads/scaffold-snapshot", revision]);
  return { repo: bare, revision, dirty: true };
}
async function changedLines(repo: string, base: string, revision: string) {
  const args = ["diff", "--no-renames", "--diff-filter=AM", "--no-ext-diff", "--no-textconv", "--no-color"];
  const [names, patch] = await Promise.all([
    git(repo, [...args, "--name-only", "-z", base, revision, "--"]),
    git(repo, [...args, "--unified=0", "--inter-hunk-context=0", base, revision, "--"]),
  ]);
  // Both Git views use the same file order. NUL-separated names preserve tabs, newlines and literal quotes.
  const files = names.split("\0").filter(Boolean).map(path => ({ path, ranges: [] as [number, number][] }));
  let index = -1;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) { index++; continue; }
    const hunk = /^@@ -[0-9,]+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const start = Number(hunk[1]), length = Number(hunk[2] ?? 1);
    if (length) files[index].ranges.push([start, start + length - 1]);
  }
  return files.filter(file => file.ranges.length);
}
type Options = { base?: string; agent?: boolean; provider?: string; model?: string; again?: boolean };
export async function launchReview(tree: Worktree, options: Options) {
  const previous = options.again ? await lastReview(tree) : null;
  const config = configSchema.parse(JSON.parse(await readFile(join(tree.repo, "scaffold.review.json"), "utf8").catch(error => {
    if (hasCode(error, "ENOENT")) return "{}"; throw error;
  })));
  const base = await baseRef(tree, options.base ?? config.base ?? previous?.base);
  const mergeBase = await git(tree.repo, ["merge-base", await ref(tree.repo, base) ?? base, tree.head]);
  const agent = options.agent ?? previous?.agent ?? false;
  let provider = options.provider ?? config.provider ?? previous?.provider ?? process.env.ASK_PROVIDER;
  const model = options.model ?? config.model ?? previous?.model;
  if (agent) {
    try {
      provider ??= (await exec("ask", ["--get-config", "provider.default"], { cwd: tree.repo })).stdout.trim();
      if (!provider) throw Error("Select an Ask provider with --provider NAME or scaffold.review.json.");
      const { stdout } = await exec("ask", ["provider", "validate", name.parse(provider), "--json"], { cwd: tree.repo });
      const reports = z.array(z.object({ checks: z.array(z.object({ status: z.string() })).min(1) })).parse(JSON.parse(stdout));
      if (reports.length !== 1 || reports[0].checks.some(check => check.status !== "ok"))
        throw Error("Ask provider validation failed for " + provider + ". Run ask provider validate " + provider + " for details.");
    } catch (err) {
      if (hasCode(err, "ENOENT")) throw Error("Install Ask and a review provider. See extras/README.md.");
      throw err;
    }
  }
  await mkdir(tree.state, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(tree.state, "review-"));
  const captured = await snapshot(tree, dir);
  const configPath = join(dir, "worker.json"), inputPath = join(dir, "input.json");
  await save(configPath, { target: basename(dir), state: join(dir, "attempts"),
    repositories: { snapshot: captured.repo, worktree: tree.repo }, harnesses: agent ? ["strands"] : [], strandsAsk: { provider, model } });
  await save(inputPath, { head: tree.head, revision: captured.revision, base: mergeBase, check: config.check, agent,
    files: agent ? await changedLines(captured.repo, mergeBase, captured.revision) : [] });
  const run = await startDetached([join(root, "workflows/branch-review.ts"), "--config", configPath, "--input", inputPath], tree.state);
  const receipt = { ...run, configPath, repo: tree.repo, branch: tree.branch, base, mergeBase, head: tree.head,
    revision: captured.revision, dirty: captured.dirty, agent, provider, model };
  await save(receiptPath(tree, run.workflowId), receipt);
  await save(tree.pointer, receipt);
  return receipt;
}

async function excerpt(dir: string, stream: string) {
  const file = await open(join(dir, stream), "r");
  try {
    const buffer = Buffer.alloc(8192);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    return buffer.toString("utf8", 0, bytesRead).trimEnd();
  } finally { await file.close(); }
}
export async function reviewState(client: Client, review: Receipt) {
  const handle = client.workflow.getHandle(review.workflowId, review.runId);
  const run = await inspectRun(handle);
  const issues: string[] = [];
  let checks: { id: string; argv: string[]; exitCode: number }[] = [];
  if (run.status === "COMPLETED") {
    const result = resultSchema.parse(await handle.result());
    checks = result.checks;
    for (const check of checks.filter(check => check.exitCode !== 0)) {
      const step = run.steps.find(s => s.id === check.id);
      issues.push(check.argv.join(" ") + " (exit " + check.exitCode + ")");
      if (step) {
        try {
          const dir = await attemptDirectory(run.workflowId, step, review.configPath);
          issues.push(...(await Promise.all(["stderr", "stdout"].map(stream => excerpt(dir, stream)))).filter(Boolean));
        } catch (err) { issues.push("Worker logs unavailable: " + String(err)); }
      }
    }
    if (result.unverified) issues.push("Reviewer returned " + result.unverified + (result.unverified === 1 ? " finding" : " findings") + " outside the changed lines. Open the reviewer conversation to inspect its response.");
    issues.push(...result.findings.map(f => f.path + ":" + f.line + "  " + f.finding));
  } else {
    for (const step of run.steps) if (step.phase === "failed") issues.push(step.id + ": " + (step.error ?? step.phase));
    if (run.status !== "RUNNING") issues.push("Workflow " + run.status.toLowerCase());
  }
  const outcome = issues.length ? "needs-attention" : run.status === "COMPLETED" ? "passed" : "running";
  return { ...review, ...run, outcome, issues, checks };
}
export function comparison(r: Receipt) {
  return `${r.branch} against ${r.base} · ${r.mergeBase.slice(0, 9)}..${r.head.slice(0, 9)} · ${r.dirty ? "includes worktree edits" : "clean worktree"}`;
}
export async function reviewCommand(client: Client, options: Options & { repo?: string; last?: boolean; detach?: boolean; json?: boolean }) {
  const tree = await worktree(resolve(options.repo ?? "."));
  const record = options.last ? await lastReview(tree) : await launchReview(tree, options);
  if (!record) { console.log(options.json ? "null" : "No review for this branch yet."); return; }
  if (options.detach) { console.log(options.json ? JSON.stringify(record) : comparison(record) + "\n" + record.workflowId); return; }
  if (!options.json) console.log(comparison(record));
  let status = await reviewState(client, record);
  while (!options.last && status.outcome === "running") {
    await delay(800); status = await reviewState(client, record);
  }
  if (options.json) console.log(JSON.stringify(status));
  else {
    console.log(status.issues.join("\n") || (status.outcome === "passed" ? "Passed" : "Running"));
    for (const check of status.checks) console.log(`  ${check.exitCode === 0 ? "pass" : "fail"}  ${check.argv.join(" ")}`);
    if (status.issues.length) console.log("Open scaffold tui --last for logs, agent follow-up or a new review.");
  }
  if (!options.last && status.outcome === "needs-attention") process.exitCode = 1;
}
