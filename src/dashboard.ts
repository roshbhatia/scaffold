import { spawn } from "node:child_process";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { WorkflowFailedError, type Client } from "@temporalio/client";
import { z } from "zod";
import { attemptDirectory, root } from "./local.js";
import { guideStep, inspectRun, listRuns } from "./runs.js";
import { comparison, lastReview, launchReview, reviewState, worktree } from "./review.js";
import { talk } from "./conversation.js";

const event = z.object({ action: z.string(), selection: z.string().optional(), text: z.string().optional() });
export async function dashboard(client: Client, configPath?: string, workflowId?: string, runId?: string, last = false) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error("The dashboard needs a terminal. Use scaffold list for JSON.");
  const tree = await worktree().catch(() => undefined);
  let review = tree && (last || workflowId) ? await lastReview(tree, workflowId) : null;
  let run: { workflowId: string; runId: string } | undefined;
  if (workflowId) {
    const selected = await client.workflow.getHandle(workflowId, runId).describe();
    run = { workflowId: selected.workflowId, runId: selected.runId };
    if (review?.runId !== run.runId) review = null;
  } else if (review) run = review;
  let steps: Awaited<ReturnType<typeof inspectRun>>["steps"] = [];
  const filters = ["", "RUNNING", "COMPLETED", "FAILED"];
  let filter = 0, notice = last && !review ? "No saved branch review in this worktree." : "", busy = false, ready = false;
  let viewer: { title: string; text: string } | undefined;
  const ui = spawn("bun", [join(root, "tui/dashboard.mjs")], { stdio: ["inherit", "inherit", "inherit", "ipc"], serialization: "json" });
  function send(message: object) { if (ui.connected) ui.send(message); }
  const handle = () => client.workflow.getHandle(run!.workflowId, run!.runId);
  async function refresh() {
    if (viewer) { send({ view: "text", ...viewer, notice }); return; }
    if (!run) {
      const rows = await listRuns(client, filters[filter]);
      const options = await Promise.all(rows.map(async row => {
        const receipt = tree && row.title === "branch-review" ? await lastReview(tree, row.workflowId) : null;
        return { value: row.runId, name: receipt ? receipt.branch + " against " + receipt.base : row.title,
          description: [row.status, receipt?.revision.slice(0, 9), row.started].filter(Boolean).join("  ·  ") };
      }));
      send({ view: "runs", title: "Workflow runs", subtitle: filters[filter] || "All statuses", notice, options });
      return;
    }
    const report = review ? await reviewState(client, review) : undefined;
    const state = report ?? await inspectRun(handle());
    steps = state.steps;
    const verdicts = new Map(report?.checks.map(c => [c.id, c.exitCode === 0 ? "passed" : "failed"]));
    const completed = steps.filter(s => s.phase === "done").length;
    send({ view: "steps", title: review ? review.branch : state.title, status: state.status, branchReview: Boolean(review),
      outcome: report?.outcome, issues: report?.issues.join("\n"),
      subtitle: review ? comparison(review) : [state.workflowId, ...state.repositories.map(r => r.repo + "@" + r.revision.slice(0, 8))].join("  ·  "), completed, total: steps.length, notice,
      options: steps.map(s => ({ value: s.id, name: s.id, kind: s.kind, phase: s.phase, agentRef: s.agentRef,
        canGuide: s.kind === "agent" && s.phase === "running" && s.harness !== "codex", description:
        [verdicts.get(s.id) ?? s.phase, s.harness ?? s.kind, s.exitCode !== undefined ? "exit " + s.exitCode : undefined, "attempt " + s.attempt, s.agentRef, s.error, s.guidance?.at(-1)?.status].filter(Boolean).join("  ·  ") })) });
  }
  async function act(action: string, selection?: string, text?: string) {
    if (action === "ready") { ready = true; return; }
    if (action === "refresh") return;
    notice = "";
    if (action === "back") { if (viewer) viewer = undefined; else { run = undefined; review = null; } return; }
    if (action === "filter") { filter = (filter + 1) % filters.length; return; }
    if (action === "review" || action === "review-agent") {
      if (!tree) throw Error("Open Scaffold from a Git worktree to review a branch.");
      send({ notice: "Starting branch review…" });
      review = await launchReview(tree, { again: true, agent: action === "review-agent" ? true : undefined });
      run = review; viewer = undefined; return;
    }
    if (action === "open" && !run) {
      const rows = await listRuns(client, filters[filter]);
      const row = rows.find(r => r.runId === selection);
      if (!row) throw Error("This run is no longer in the list.");
      review = tree ? await lastReview(tree, row.workflowId) : null;
      run = row; return;
    }
    if (!run) return;
    const step = steps.find(s => s.id === selection);
    const config = review?.configPath ?? configPath;
    if (action === "result") {
      if (review) {
        const report = await reviewState(client, review);
        viewer = { title: "Review result", text: [report.outcome, ...report.issues,
          ...report.checks.map(c => (c.exitCode ? "FAIL  " : "PASS  ") + c.argv.join(" "))].join("\n") };
      } else {
        try { viewer = { title: "Workflow result", text: JSON.stringify(await handle().result(), null, 2) }; }
        catch (error) {
          if (!(error instanceof WorkflowFailedError)) throw error;
          viewer = { title: "Workflow failure", text: String(error.cause ?? error) };
        }
      }
    }
    if (action === "cancel") { await handle().cancel(); notice = "Cancellation requested."; }
    if (!step) return;
    if (action === "retry") { await handle().signal("retry", step.id, step.attempt); notice = "Retry requested."; }
    if (action === "guide" && text) { await guideStep(handle(), step, text); notice = "Instruction queued."; }
    if (action === "talk") await talk(run.workflowId, step, config);
    if (action === "logs") {
      const dir = await attemptDirectory(run.workflowId, step, config);
      const lines = [];
      for (const stream of ["stdout", "stderr"]) {
        const fd = await open(join(dir, stream), "r");
        try {
          const { size } = await fd.stat(), bytes = Buffer.alloc(Math.min(size, 16384));
          const { bytesRead } = await fd.read(bytes, 0, bytes.length, size - bytes.length);
          lines.push(stream + (size > bytes.length ? " (tail)" : ""), bytes.toString("utf8", 0, bytesRead));
        } finally { await fd.close(); }
      }
      viewer = { title: step.id + " logs", text: lines.join("\n") };
    }
  }
  // A key pressed during a visibility query still acts on the row the user selected.
  let pending = Promise.resolve();
  function dispatch(action: string, selection?: string, text?: string) {
    pending = pending.then(async () => {
      busy = true;
      try { await act(action, selection, text); await refresh(); }
      catch (err) { notice = err instanceof Error ? err.message : String(err); send({ notice }); }
      finally { if (action === "talk") send({ resume: true }); busy = false; }
    });
  }
  ui.on("message", message => {
    const parsed = event.safeParse(message);
    if (parsed.success) dispatch(parsed.data.action, parsed.data.selection, parsed.data.text);
  });
  const timer = setInterval(() => { if (ready && !busy && !viewer) dispatch("refresh"); }, 2000);
  try {
    await new Promise<void>((ok, fail) => {
      ui.once("error", fail);
      ui.once("exit", (code, signal) => code === 0 || signal === "SIGINT" ? ok() : fail(Error("OpenTUI exited with " + (signal ?? code))));
    });
  } finally { clearInterval(timer); }
}
