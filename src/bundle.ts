import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { bundleWorkflowCode } from "@temporalio/worker";
import { z } from "zod";
import { name } from "./protocol.js";
import { save } from "./storage.js";

const require = createRequire(import.meta.url);
const archive = z.object({
  title: name, schema: z.record(z.string(), z.unknown()),
  lock: z.string().length(64), code: z.string().min(1),
});
function hash(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}
async function lock() {
  return hash(await readFile(new URL("../package-lock.json", import.meta.url)));
}
export async function prepare(source: string, destination: string) {
  const root = fileURLToPath(new URL("../.codemode", import.meta.url));
  await mkdir(root, { recursive: true });
  const tmp = await mkdtemp(join(root, "bundle-"));
  try {
    const definition = join(tmp, "definition.cjs");
    await build({
      entryPoints: [resolve(source)], outfile: definition, bundle: true,
      platform: "node", target: "node22", format: "cjs", external: ["@temporalio/*"],
      alias: { codemode: fileURLToPath(new URL("./sdk.js", import.meta.url)) },
    });
    const spec = require(definition).default;
    const title = name.parse(spec.title);
    const schema = z.toJSONSchema(spec.inputSchema);
    const entry = join(tmp, "entry.cjs");
    await writeFile(entry, 'exports.execute = require("./definition.cjs").default.execute;\n');
    const { code } = await bundleWorkflowCode({ workflowsPath: entry });
    const data = archive.parse({ code, title, schema, lock: await lock() });
    await mkdir(dirname(resolve(destination)), { recursive: true });
    await save(destination, data);
    return { title, digest: hash(JSON.stringify(data)) };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
export async function loadBundle(path: string) {
  const data = archive.parse(JSON.parse(await readFile(path, "utf8")));
  if (data.lock !== await lock()) throw Error("Workflow bundle requires a different dependency lock");
  return { ...data, digest: hash(JSON.stringify(data)) };
}
