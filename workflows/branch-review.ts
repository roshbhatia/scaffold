import { workflow, z } from "scaffold";

const input = z.object({
  base: z.string(), revision: z.string(), head: z.string(),
  files: z.array(z.object({ path: z.string(), ranges: z.array(z.tuple([z.number(), z.number()])) })),
  check: z.array(z.string()).optional(), agent: z.boolean(),
});
const finding = z.object({ path: z.string(), line: z.number().int().positive(), finding: z.string() });

export default workflow("branch-review", input, async (run, change) => {
  const workspace = { repo: "snapshot", revision: change.revision };
  const checks = [{ id: "patch", argv: ["git", "diff", "--check", change.base, "HEAD"], workspace }];
  if (change.check) checks.push({ id: "repository-check", argv: change.check, workspace: { repo: "worktree", revision: change.head } });
  const results = await Promise.all(checks.map(async ({ id, argv, workspace }) => ({
    id, argv, ...await run.exec(id, { workspace, argv, inWorktree: id === "repository-check" }),
  })));
  const reported = change.agent ? await run.agent("reviewer", {
    harness: "strands", workspace, output: z.array(finding),
    prompt: "Review the branch changes relative to the supplied merge-base commit. Use git_diff to inspect the patch. Return actionable findings on added or modified lines. Cite the exact path and line in the supplied ranges. Return an empty array if you find none.",
    input: { base: change.base, files: change.files },
  }) : [];
  const files = new Map(change.files.map(file => [file.path, file.ranges]));
  const findings = reported.filter(({ path, line }) => files.get(path)?.some(([first, last]) => first <= line && line <= last));
  return { checks: results, findings, unverified: reported.length - findings.length };
});
