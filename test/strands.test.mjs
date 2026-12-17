import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { invoke } from "../dist/agents.js";

test("Strands uses the selected Ask provider and passes its Git tool result back to the model", async t => {
  const dir = await mkdtemp(join(tmpdir(), "scaffold-ask-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = join(dir, "calls.jsonl");
  await writeFile(join(dir, "ask"), `#!/usr/bin/env node
    const fs = require("node:fs");
    const { messages, tools } = JSON.parse(fs.readFileSync(0, "utf8"));
    fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)) + "\\n");
    const result = messages.at(-1).content.find(block => block.toolResult)?.toolResult;
    const call = result
      ? { tool: "strands_structured_output", input: { value: result.content[0].text.trim() } }
      : { tool: "read_file", input: { path: "package.json" } };
    if (!tools.some(tool => tool.name === call.tool)) process.exit(2);
    console.log(JSON.stringify(call));
  `, { mode: 0o700 });
  const previousPath = process.env.PATH;
  process.env.PATH = dir + ":" + previousPath;
  t.after(() => { process.env.PATH = previousPath; });
  const { result } = await invoke({
    kind: "agent", workspace: { repo: "fixture", revision: "a".repeat(40) }, harness: "strands", prompt: "Read package.json.", schema: { type: "string" },
  }, { skills: {}, strandsAsk: { provider: "fixture", model: "fixture-model" } }, process.cwd(), AbortSignal.timeout(15000));
  assert.equal(JSON.parse(result).name, "scaffold");
  const args = (await readFile(calls, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(args.length, 2);
  for (const call of args) {
    assert.deepEqual(call.slice(0, 8), ["--quiet", "--schema", "tool:string,input:object", "--provider", "fixture", "--model", "fixture-model", "--"]);
  }
});

test("a running Strands attempt picks up guidance on its next model call", async t => {
  const { queueGuidance, pickUpGuidance, guidance } = await import("../dist/guidance.js");
  const dir = await mkdtemp(join(tmpdir(), "scaffold-guidance-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "request.json"), JSON.stringify({ op: { kind: "agent" }, guidance: true }));
  await writeFile(join(dir, "ask"), `#!/usr/bin/env node
    const fs = require("node:fs");
    const { messages } = JSON.parse(fs.readFileSync(0, "utf8"));
    const guided = JSON.stringify(messages).includes("use the second name");
    console.log(JSON.stringify(guided
      ? { tool: "strands_structured_output", input: { value: "second" } }
      : { tool: "list_files", input: {} }));
  `, { mode: 0o700 });
  const previousPath = process.env.PATH;
  process.env.PATH = dir + ":" + previousPath;
  t.after(() => { process.env.PATH = previousPath; });
  let calls = 0;
  let saved;
  const reply = await invoke({
    kind: "agent", workspace: { repo: "fixture", revision: "a".repeat(40) }, harness: "strands", prompt: "List the files.", schema: { type: "string" },
  }, { skills: {}, strandsAsk: { provider: "fixture" } }, process.cwd(), AbortSignal.timeout(15000),
  undefined, async messages => { saved = messages; }, async () => {
    if (++calls === 2) {
      const receipt = await queueGuidance(dir, "use the second name");
      assert.equal(receipt.status, "queued");
    }
    return pickUpGuidance(dir);
  });
  assert.equal(reply.result, "second");
  assert.deepEqual((await guidance(dir)).map(row => row.status), ["picked-up"]);
  assert.match(JSON.stringify(saved), /use the second name/);
  assert.equal(await pickUpGuidance(dir), "");
});
