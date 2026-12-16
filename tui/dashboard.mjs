import {
  BoxRenderable, createCliRenderer, InputRenderable, InputRenderableEvents,
  ScrollBoxRenderable, SelectRenderable, SelectRenderableEvents, TextRenderable,
} from "@opentui/core";
import { stripVTControlCharacters } from "node:util";

const send = (action, extra = {}) => process.send?.({ action, ...extra });
const clean = value => stripVTControlCharacters(String(value ?? "")).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const renderer = await createCliRenderer({ exitOnCtrlC: true, consoleMode: "disabled",
  onDestroy() { if (process.connected) process.disconnect(); } });
const canvas = new BoxRenderable(renderer, { flexDirection: "column", width: "100%", height: "100%", paddingX: 1 });
renderer.root.add(canvas);
const title = new TextRenderable(renderer, { content: "Scaffold", fg: "#85d8c5" });
const subtitle = new TextRenderable(renderer, { fg: "#a6b7c5", wrapMode: "word" });
const progress = new TextRenderable(renderer, { fg: "#85d8c5" });
const panel = new BoxRenderable(renderer, { flexGrow: 1, minHeight: 1, border: true, borderColor: "#54657a", flexDirection: "column" });
const list = new SelectRenderable(renderer, { flexGrow: 1, showDescription: true, showScrollIndicator: true, wrapSelection: false,
  selectedBackgroundColor: "#28455b", selectedTextColor: "#ffffff", selectedDescriptionColor: "#b2ded4", options: [] });
const body = new ScrollBoxRenderable(renderer, { flexGrow: 1, visible: false, scrollX: false });
const content = new TextRenderable(renderer, { wrapMode: "word" });
const issues = new TextRenderable(renderer, { fg: "#f5c683", maxHeight: 4, wrapMode: "word" });
const notice = new TextRenderable(renderer, { fg: "#f5c683", wrapMode: "word" });
const input = new InputRenderable(renderer, { visible: false, placeholder: "Instruction for selected agent", maxLength: 8192 });
const help = new TextRenderable(renderer, { fg: "#acb9c7", wrapMode: "word" });
for (const item of [title, subtitle, progress, issues, panel, notice, input, help]) canvas.add(item);
panel.add(list); panel.add(body); body.add(content);
list.focus();
let screen = { view: "runs", options: [] }, confirm, guiding, paused = false;
let lastOptions = "";
const selected = () => list.getSelectedOption();
function hints() {
  if (guiding) help.content = "Enter send   Esc back";
  else if (confirm) help.content = (confirm.action === "retry" ? "Retry this failed attempt?" : "Cancel workflow? Detached commands may continue.") + "   y yes   Esc back";
  else if (screen.view === "text") help.content = "↑↓ scroll   Esc back";
  else if (screen.view === "runs") help.content = "Enter inspect   f filter   q quit";
  else {
    const step = selected();
    const keys = screen.branchReview ? ["n rerun branch review", "a agent review"] : [];
    if (step?.kind === "exec") keys.push("l logs");
    if (step?.agentRef) keys.push("t resume in agents");
    else if (step && step.kind !== "exec") keys.push("t talk");
    if (screen.status === "RUNNING") {
      if (step?.kind === "agent" && step.phase === "running") keys.push("g guide");
      if (step?.phase === "failed") keys.push("r retry");
      keys.push("c cancel");
    }
    if (screen.status === "COMPLETED") keys.push("v result");
    if (screen.status === "FAILED") keys.push("v failure");
    help.content = [...keys, "Esc runs"].join("   ");
  }
}
function perform(action, extra = {}) { send(action, { selection: selected()?.value, ...extra }); }
list.on(SelectRenderableEvents.SELECTION_CHANGED, hints);
list.on(SelectRenderableEvents.ITEM_SELECTED, () => { if (screen.view === "runs") perform("open"); });
function endInput() { guiding = undefined; input.blur(); input.visible = false; input.value = ""; list.focus(); hints(); }
input.on(InputRenderableEvents.ENTER, () => {
  const text = input.value.trim();
  if (text && guiding) send("guide", { selection: guiding, text });
  endInput();
});
renderer.keyInput.on("keypress", async key => {
  if (paused) return;
  const k = key.name;
  if (guiding) { if (k === "escape") endInput(); return; }
  if (confirm) {
    if (k === "y") send(confirm.action, { selection: confirm.selection });
    confirm = undefined; hints(); return;
  }
  if (k === "escape" || k === "q") {
    if (screen.view === "runs") renderer.destroy(); else perform("back");
    return;
  }
  if (screen.view === "text") {
    if (["up", "k", "down", "j"].includes(k)) body.scrollBy(k === "up" || k === "k" ? -1 : 1);
    return;
  }
  if (screen.branchReview && (k === "n" || k === "a")) { perform(k === "n" ? "review" : "review-agent"); return; }
  if (screen.view === "runs") { if (k === "f") perform("filter"); return; }
  const step = selected();
  if (k === "v" && ["COMPLETED", "FAILED"].includes(screen.status)) perform("result");
  if (k === "l" && step?.kind === "exec") perform("logs");
  if (k === "t" && step && (step.agentRef || step.kind !== "exec")) {
    paused = true; await renderer.suspend(); perform("talk");
  }
  if (screen.status !== "RUNNING") return;
  if (k === "g" && step?.kind === "agent" && step.phase === "running") {
    guiding = step.value; input.visible = true; input.focus(); hints();
  }
  if (k === "c" || (k === "r" && step?.phase === "failed")) {
    confirm = { action: k === "c" ? "cancel" : "retry", selection: step?.value }; hints();
  }
});
process.on("message", async msg => {
  if (msg.resume) { await renderer.resume(); paused = false; return; }
  notice.content = clean(msg.notice);
  notice.visible = Boolean(msg.notice);
  if (!msg.view) return;
  const changed = screen.view !== msg.view || screen.title !== msg.title;
  screen = msg;
  title.content = "Scaffold  /  " + clean(msg.title);
  subtitle.content = clean(msg.subtitle); subtitle.visible = Boolean(msg.subtitle);
  progress.visible = msg.view === "steps";
  if (progress.visible) {
    const filled = Math.round(12 * msg.completed / (msg.total || 1));
    progress.content = `${"━".repeat(filled)}${"─".repeat(12 - filled)}  ${msg.completed}/${msg.total} steps   ${msg.outcome ?? msg.status}`;
  }
  issues.content = clean(msg.issues); issues.visible = Boolean(msg.issues);
  list.visible = msg.view !== "text"; body.visible = !list.visible;
  if (body.visible) {
    list.blur(); content.content = clean(msg.text);
    if (changed) body.scrollTo(0);
  } else {
    const options = msg.options.map(o => ({ ...o, name: clean(o.name), description: clean(o.description) }));
    const signature = JSON.stringify(options);
    if (changed || signature !== lastOptions) {
      const value = changed ? undefined : selected()?.value;
      list.options = options;
      if (options.length) list.setSelectedIndex(Math.max(0, options.findIndex(o => o.value === value)));
      lastOptions = signature;
    }
    if (!guiding) list.focus();
  }
  panel.title = msg.view === "steps" ? " Steps " : msg.view === "runs" ? " Runs " : " Output ";
  hints();
});
process.on("disconnect", () => renderer.destroy());
send("ready");
