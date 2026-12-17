import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { harness, name, type Attempt } from "./protocol.js";

const absolute = z.string().refine(isAbsolute, "Expected an absolute target-local path");
const configSchema = z.object({
  target: name,
  state: absolute,
  repositories: z.record(name, absolute).default({}),
  harnesses: z.array(harness).default([]),
  skills: z.record(name, absolute).default({}),
  opencodeModel: z.object({ providerID: z.string().min(1), id: z.string().min(1) }).optional(),
  opencodeUrl: z.url().optional(),
  strandsAsk: z.object({ provider: name.optional(), model: z.string().min(1).optional() }).optional(),
  timeoutMs: z.number().int().min(1000).max(86400000).default(1800000),
});
export type Config = z.infer<typeof configSchema>;
export async function loadConfig(path: string) {
  return configSchema.parse(JSON.parse(await readFile(path, "utf8")));
}
export function attemptKey(r: Attempt) {
  return createHash("sha256").update(JSON.stringify([r.ns, r.run, r.id, r.attempt, r.target])).digest("hex");
}
export function directory(config: Config, request: Attempt) {
  return resolve(config.state, attemptKey(request));
}
export async function save(path: string, value: unknown) {
  const tmp = path + "." + randomUUID();
  await writeFile(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx", flush: true });
  await rename(tmp, path);
}
export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
