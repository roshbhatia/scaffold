import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { receipt, type Receipt } from "./protocol.js";
import { hasCode, save } from "./storage.js";

const record = z.object({ text: z.string().trim().min(1).max(8192) });
export async function queueGuidance(dir: string, text: string) {
  const instruction = record.parse({ text });
  const request = JSON.parse(await readFile(join(dir, "request.json"), "utf8"));
  if (request.op?.kind !== "agent" || request.guidance !== true) throw Error("This attempt does not support live guidance.");
  const box = join(dir, "guidance");
  await mkdir(box, { recursive: true, mode: 0o700 });
  const id = Date.now() + "-" + randomUUID();
  await save(join(box, id + ".queued.json"), instruction);
  return receipt.parse({ id, status: "queued" });
}
export async function guidance(dir: string) {
  const box = join(dir, "guidance");
  const files = await readdir(box).catch(error => { if (hasCode(error, "ENOENT")) return []; throw error; });
  const rows: Receipt[] = [];
  for (const file of files.sort()) {
    const match = /^(\d+-[a-f0-9-]+)\.(queued|picked-up)\.json$/.exec(file);
    if (match) rows.push(receipt.parse({ id: match[1], status: match[2] }));
  }
  return rows;
}
// Only the agent process consumes this attempt's inbox, at harness callbacks.
export async function pickUpGuidance(dir: string) {
  const texts: string[] = [];
  for (const { id, status } of await guidance(dir)) {
    if (status !== "queued") continue;
    const base = join(dir, "guidance", id);
    try { await rename(base + ".queued.json", base + ".picked-up.json"); }
    catch (error) { if (hasCode(error, "ENOENT")) continue; throw error; }
    texts.push(record.parse(JSON.parse(await readFile(base + ".picked-up.json", "utf8"))).text);
  }
  return texts.join("\n\n");
}
