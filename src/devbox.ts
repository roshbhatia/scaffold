import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadBundle } from "./bundle.js";
import { name } from "./protocol.js";
import { loadConfig } from "./storage.js";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));

export async function startDevboxWorker(box: string, bundlePath: string, configPath: string, remoteRoot: string) {
  name.parse(box);
  if (!posix.isAbsolute(remoteRoot)) throw Error("The deployment directory must be an absolute path on the devbox");
  const bundle = await loadBundle(bundlePath);
  const config = await loadConfig(configPath);
  const dir = await mkdtemp(join(tmpdir(), "scaffold-upload-"));
  const deployment = posix.join(remoteRoot, bundle.digest, randomUUID());
  const archive = join(dir, "worker.tar.gz");
  try {
    await copyFile(bundlePath, join(dir, "bundle.json"));
    await copyFile(configPath, join(dir, "target.json"));
    await exec("tar", ["-czf", archive, "-C", root, "dist", "package.json", "package-lock.json", "-C", dir, "bundle.json", "target.json"]);
    await exec("devbox", ["upload", "--mkdir", box, archive, posix.join(deployment, "worker.tar.gz")]);
    await exec("devbox", ["exec", box, "--", "sh", "-ec",
      'cd "$1" && tar -xzf worker.tar.gz && npm ci --omit=dev --no-audit --no-fund', "install-worker", deployment],
      { maxBuffer: 8 * 1024 * 1024 });
    const { stdout } = await exec("devbox", ["exec", "-d", box, "--", "sh", "-ec",
      'cd "$1" && exec node dist/cli.js worker bundle.json --config target.json', "run-worker", deployment]);
    const execution = stdout.trim();
    if (!execution) throw Error("Missing detached execution reference. Inspect the devbox before relaunching.");
    return { box, target: config.target, digest: bundle.digest, deployment, execution };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
