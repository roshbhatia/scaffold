import { workflow, z } from "scaffold";

const workspace = z.object({ repo: z.string(), revision: z.string() });

export default workflow("check-commit", workspace, async (run, workspace) => {
  const check = await run.exec("check-patch", {
    workspace,
    argv: ["git", "show", "--check", "--format=oneline", "HEAD"],
  });
  if (check.exitCode !== 0) throw Error(`git show --check failed. See ${check.stdout} and ${check.stderr}`);
  return check;
});
