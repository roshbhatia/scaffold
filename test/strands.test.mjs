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
    kind: "agent", harness: "strands", prompt: "Read package.json.", schema: { type: "string" },
  }, { skills: {}, strandsAsk: { provider: "fixture", model: "fixture-model" } }, process.cwd(), AbortSignal.timeout(15000));
  assert.equal(JSON.parse(result).name, "scaffold");
  const args = (await readFile(calls, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(args.length, 2);
  for (const call of args) {
    assert.deepEqual(call.slice(0, 7), ["--quiet", "--json", "--provider", "fixture", "--model", "fixture-model", "--"]);
  }
});
