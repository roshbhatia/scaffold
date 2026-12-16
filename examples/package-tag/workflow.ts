import { workflow, z } from "scaffold";

const workspace = z.object({ repo: z.string(), revision: z.string() });

export default workflow("package-tag", workspace, async (run, workspace) => {
  const version = await run.json("read-version", {
    workspace,
    argv: ["cat", "package.json"],
    field: "version",
    output: z.string().min(1),
  });
  const tag = `v${version}`;
  const check = await run.exec("find-tag", {
    workspace,
    argv: ["git", "show-ref", "--verify", "--quiet", `refs/tags/${tag}`],
  });
  if (check.exitCode > 1) throw Error(`git show-ref failed. See ${check.stderr}`);
  return { tag, exists: check.exitCode === 0 };
});
