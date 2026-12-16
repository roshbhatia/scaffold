import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { bundleWorkflowCode, DefaultLogger } from "@temporalio/worker";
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
  const root = resolve(process.env.SCAFFOLD_HOME ?? ".scaffold");
  await mkdir(root, { recursive: true });
  // Temporal and webpack must address the generated in-memory entrypoint by the same absolute path.
  const tmp = await mkdtemp(join(await realpath(root), "bundle-"));
  try {
    await symlink(fileURLToPath(new URL("../node_modules", import.meta.url)), join(tmp, "node_modules"), "dir");
    const definition = join(tmp, "definition.cjs");
    const sdk = fileURLToPath(new URL("./sdk.js", import.meta.url));
    await build({
      entryPoints: [resolve(source)], outfile: definition, bundle: true,
      platform: "node", target: "node22", format: "cjs", external: ["@temporalio/*"],
      alias: { scaffold: sdk, codemode: sdk },
    });
    const spec = require(definition).default;
    const title = name.parse(spec.title);
    const schema = z.toJSONSchema(spec.inputSchema);
    const entry = join(tmp, "entry.cjs");
    await writeFile(entry, 'exports.execute = require("./definition.cjs").default.execute;\n');
    const { code } = await bundleWorkflowCode({ workflowsPath: entry, logger: new DefaultLogger("WARN") });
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
  const installed = await lock();
  // This release changed only the root package name and bin in the lockfile.
  const matchesBeforeRename = installed === "732b694a6ef0e39a5dbe1c1fee4f5f471903ba99891bb902fc351bb63f4126dd"
    && data.lock === "d263d3502494dc30d7b1b91a5a7d60caf79ef59c06bf1aebff0566a734775a98";
  if (data.lock !== installed && !matchesBeforeRename) throw Error("Workflow bundle requires a different dependency lock");
  return { ...data, digest: hash(JSON.stringify(data)) };
}
