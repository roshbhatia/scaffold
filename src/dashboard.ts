import { open } from "node:fs/promises";
import { join } from "node:path";
import { emitKeypressEvents, type Key } from "node:readline";
import { createInterface } from "node:readline/promises";
import { stripVTControlCharacters } from "node:util";
import type { Client } from "@temporalio/client";
import { guideStep, inspectRun, listRuns, type RunRow } from "./runs.js";
import { attemptDirectory, startDetached } from "./local.js";
import { talk } from "./conversation.js";

function clean(text: string) {
  return stripVTControlCharacters(text).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
}
export async function dashboard(client: Client, configPath?: string) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) throw Error("The dashboard needs a terminal. Use scaffold list for JSON.");
  const filters = ["", "RUNNING", "COMPLETED", "FAILED"];
  let runs: RunRow[] = [], runIndex = 0, stepIndex = 0, filter = 0;
  let detail: Awaited<ReturnType<typeof inspectRun>> | undefined;
  let confirm: "cancel" | "retry" | "start" | undefined;
  let viewer: { title: string; lines: string[] } | undefined, offset = 0, notice = "";
  let receipt = "";
  let busy = false, suspended = false, closed = false;
  const leaveScreen = () => { stdin.setRawMode(false); stdout.write("\x1b[?25h\x1b[?1049l"); };
  const enterScreen = () => { stdout.write("\x1b[?1049h\x1b[?25l"); stdin.setRawMode(true); stdin.resume(); };
  const selected = () => detail?.steps[stepIndex];
  const handle = () => client.workflow.getHandle(detail!.workflowId, detail!.runId);
  function draw() {
    if (closed || suspended) return;
    const width = Math.max(1, (stdout.columns || 80) - 1), height = Math.max(4, stdout.rows || 24);
    const lines = [detail ? "SCAFFOLD   /   " + detail.status : "SCAFFOLD   /   Runs    " + (filters[filter] || "ALL")];
    let items: string[], index: number, footer: string;
    if (viewer) {
      lines.push(viewer.title + "   " + detail?.workflowId);
      items = viewer.lines.flatMap(line => clean(line).match(new RegExp(".{1," + width + "}", "gu")) ?? [""]);
      index = offset;
      footer = "↑↓ scroll   Esc back";
    } else if (detail) {
      const { steps } = detail, done = steps.filter(s => s.phase === "done").length;
      lines.push(runs.find(row => row.runId === detail?.runId)?.title ?? detail.workflowId, `[${"#".repeat(Math.round(12 * done / (steps.length || 1)))}${"-".repeat(12 - Math.round(12 * done / (steps.length || 1)))}]  ${done}/${steps.length} recorded steps done`);
      items = steps.map((s, i) => `${i === stepIndex ? ">" : " "} ${i === steps.length - 1 ? "└─" : "├─"} ${s.id}  ${s.phase}  #${s.attempt}  ${s.harness ?? s.kind ?? ""}  ${s.target}`);
      if (!items.length) items.push("Waiting for the worker to record a step.");
      index = stepIndex;
      footer = "↑↓ step" + (selected()?.kind === "exec" ? "   l logs" : "") + (selected() && selected()?.kind !== "exec" ? "   t talk" : "") + (selected()?.kind === "agent" && selected()?.phase === "running" ? "   g guide" : "")
        + (selected()?.phase === "failed" && detail.status === "RUNNING" ? "   r retry" : "")
        + (detail.status === "RUNNING" ? "   c cancel" : "") + (detail.status === "COMPLETED" ? "   v result" : "") + "   Esc back";
    } else {
      lines.push("    STATUS         WORKFLOW");
      items = runs.map((r, i) => `${i === runIndex ? ">" : " "}   ${r.status.padEnd(12)}   ${r.title}${r.title !== r.workflowId ? "  " + r.workflowId : ""}`);
      if (!items.length) items.push("No matching runs. Try scaffold start check-commit");
      index = runIndex;
      footer = "↑↓ select   Enter inspect   f filter   n run check-commit   q quit";
    }
    const message = confirm === "cancel" ? "Cancel this workflow? Detached commands may continue. [y/N]"
      : confirm === "start" ? "Run check-commit against the current repository? [y/N]"
      : confirm === "retry" ? "Retry this failed attempt? [y/N]" : notice || selected()?.error || receipt;
    const room = Math.max(1, height - lines.length - (message ? 2 : 1));
    const first = Math.max(0, Math.min(viewer ? index : index - room + 1, items.length - room));
    lines.push(...items.slice(first, first + room));
    if (message) lines.push(message);
    lines.push(footer);
    stdout.write("\x1b[H\x1b[J" + lines.slice(0, height).map((line, i) => {
      const value = clean(line).slice(0, width);
      return i === 0 || value.startsWith(">") ? "\x1b[7m" + value + "\x1b[0m" : value;
    }).join("\r\n"));
  }
  async function refresh() {
    if (detail) {
      const id = selected()?.id;
      detail = await inspectRun(handle());
      stepIndex = Math.max(0, detail.steps.findIndex(step => step.id === id));
      receipt = "";
      const last = selected()?.guidance?.at(-1);
      if (last) receipt = "Last instruction: " + last.status;
    } else {
      const id = runs[runIndex]?.runId;
      runs = await listRuns(client, filters[filter]);
      runIndex = Math.max(0, runs.findIndex(run => run.runId === id));
    }
  }
  let finish: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  async function action(key: Key) {
    if (confirm) {
      const decision = confirm;
      confirm = undefined;
      if (key.name !== "y") return;
      if (decision === "start") {
        notice = "Starting check-commit…"; draw();
        const run = await startDetached(["check-commit"]);
        detail = await inspectRun(client.workflow.getHandle(run.workflowId, run.runId));
        stepIndex = 0; notice = ""; return;
      }
      if (decision === "cancel") await handle().cancel();
      else await handle().signal("retry", selected()!.id, selected()!.attempt);
      notice = decision === "cancel" ? "Cancellation requested." : "Retry requested.";
      return;
    }
    if (key.name === "escape" || key.name === "q") {
      if (viewer) { viewer = undefined; offset = 0; }
      else if (detail) { detail = undefined; notice = ""; receipt = ""; await refresh(); }
      else finish();
      return;
    }
    if (key.name === "up" || key.name === "down" || key.name === "j" || key.name === "k") {
      const delta = key.name === "down" || key.name === "j" ? 1 : -1;
      if (viewer) offset = Math.max(0, offset + delta);
      else if (detail) stepIndex = Math.max(0, Math.min(detail.steps.length - 1, stepIndex + delta));
      else runIndex = Math.max(0, Math.min(runs.length - 1, runIndex + delta));
      notice = ""; receipt = "";
      return;
    }
    if (viewer) return;
    if (!detail) {
      if (key.name === "n") confirm = "start";
      if (key.name === "f") { filter = (filter + 1) % filters.length; await refresh(); }
      if (key.name === "return" && runs[runIndex]) {
        const row = runs[runIndex];
        detail = await inspectRun(client.workflow.getHandle(row.workflowId, row.runId));
        stepIndex = 0; notice = "";
      }
      return;
    }
    const step = selected();
    if (key.name === "v" && detail.status === "COMPLETED") viewer = { title: "Result", lines: JSON.stringify(await handle().result(), null, 2).split("\n") };
    if (key.name === "l" && step?.kind === "exec") {
      const dir = await attemptDirectory(detail.workflowId, step, configPath);
      const lines: string[] = [];
      for (const stream of ["stdout", "stderr"]) {
        const fd = await open(join(dir, stream), "r");
        try {
          const { size } = await fd.stat();
          const bytes = Buffer.alloc(Math.min(size, 16384));
          const { bytesRead } = await fd.read(bytes, 0, bytes.length, size - bytes.length);
          lines.push(stream + (size > bytes.length ? " (tail)" : ""), ...bytes.toString("utf8", 0, bytesRead).split("\n"));
        } finally { await fd.close(); }
      }
      viewer = { title: step.id + " logs", lines };
    }
    if (key.name === "c" && detail.status === "RUNNING") confirm = "cancel";
    if (key.name === "r" && detail.status === "RUNNING" && step?.phase === "failed") confirm = "retry";
    const guiding = key.name === "g" && step?.kind === "agent" && step.phase === "running" && detail.status === "RUNNING";
    if (step && ((key.name === "t" && step.kind !== "exec") || guiding)) {
      suspended = true;
      stdin.off("keypress", keypress);
      leaveScreen(); stdin.pause();
      try {
        if (guiding) {
          const line = createInterface({ input: stdin, output: stdout });
          let text: string;
          try { text = await line.question("Instruction (Enter to go back): "); } finally { line.close(); }
          if (text.trim()) {
            await guideStep(handle(), step, text); notice = ""; receipt = "Last instruction: queued";
          }
        } else await talk(detail.workflowId, step, configPath);
      }
      finally { enterScreen(); stdin.on("keypress", keypress); suspended = false; }
    }
  }
  async function update(fn: () => Promise<void>) {
    if (busy || closed) return;
    busy = true;
    try { await fn(); } catch (err) { notice = err instanceof Error ? err.message : String(err); }
    finally { busy = false; draw(); }
  }
  function keypress(_: string, key: Key) {
    if (key.ctrl && key.name === "c") { finish(); return; }
    void update(() => action(key));
  }
  enterScreen();
  emitKeypressEvents(stdin);
  stdin.on("keypress", keypress); stdout.on("resize", draw);
  const timer = setInterval(() => { if (!confirm && !viewer) void update(refresh); }, 2000);
  try { await update(refresh); await done; }
  finally {
    closed = true; clearInterval(timer); stdin.off("keypress", keypress); stdout.off("resize", draw);
    leaveScreen(); stdin.pause();
  }
}
