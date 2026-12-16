import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { operation, type Activities, type Observation } from "./protocol.js";
import { attemptKey, directory, hasCode, save, type Config } from "./storage.js";

const observation = z.object({
  phase: z.enum(["running", "failed", "done", "unknown"]),
  error: z.string().optional(), result: z.unknown().optional(), session: z.string().optional(),
});
export function activities(config: Config): Activities {
  return {
    async launch(request) {
      if (request.target !== config.target) throw Error("Target identity mismatch");
      const dir = directory(config, request);
      await mkdir(config.state, { recursive: true, mode: 0o700 });
      try {
        await mkdir(dir, { mode: 0o700 });
      } catch (error) {
        if (hasCode(error, "EEXIST")) return attemptKey(request);
        throw error;
      }
      // A reserved directory is retained even when a worker dies before spawn.
      // Observers can report uncertainty without launching a replacement.
      try {
        const op = operation.parse(request.operation);
        if (!Object.hasOwn(config.repositories, op.workspace.repo)) throw Error("Unknown repository: " + op.workspace.repo);
        if (op.kind === "agent") {
          if (!config.harnesses.includes(op.harness)) throw Error("Harness unavailable: " + op.harness);
          if (op.skill && !Object.hasOwn(config.skills, op.skill)) throw Error("Skill unavailable: " + op.skill);
        }
        await save(join(dir, "request.json"), { op, config, key: attemptKey(request) });
        const child = spawn(process.execPath, [fileURLToPath(new URL("./runner.js", import.meta.url)), dir], {
          stdio: "ignore", detached: true,
        });
        await new Promise<void>((ok, fail) => {
          child.once("error", fail);
          child.once("spawn", ok);
        });
        child.unref();
      } catch (error) {
        await save(join(dir, "result.json"), { phase: "failed", error: String(error) });
      }
      return attemptKey(request);
    },
    async observe(request): Promise<Observation> {
      if (request.target !== config.target) throw Error("Target identity mismatch");
      const dir = directory(config, request);
      try {
        return observation.parse(JSON.parse(await readFile(join(dir, "result.json"), "utf8")));
      } catch (error) {
        if (!hasCode(error, "ENOENT")) throw error;
      }
      try {
        const { pid } = z.object({ pid: z.number().int().positive() }).parse(JSON.parse(await readFile(join(dir, "process.json"), "utf8")));
        process.kill(pid, 0);
        return { phase: "running" };
      } catch (error) {
        if (hasCode(error, "ENOENT") || hasCode(error, "ESRCH")) return { phase: "unknown" };
        throw error;
      }
    },
  };
}
