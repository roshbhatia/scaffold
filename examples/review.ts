import { workflow, z } from "scaffold";

const findings = z.array(z.object({ path: z.string(), finding: z.string() }));
const input = z.object({ repo: z.string(), revision: z.string(), secondTarget: z.string().optional() });
export default workflow("review", input, async (run, { repo, revision, secondTarget }) => {
  const workspace = { repo, revision };
  const [changes, callers] = await Promise.all([
    run.agent("changes", {
      harness: "claude", skill: "review-change-groups", workspace,
      prompt: "Review this commit relative to its first parent.", output: findings,
    }),
    run.agent("callers", {
      harness: "opencode", skill: "review-call-graph", workspace, target: secondTarget,
      prompt: "Trace callers affected by this commit.", output: findings,
    }),
  ]);
  return run.agent("summary", {
    harness: "claude", workspace, input: { changes, callers },
    prompt: "Return findings that warrant the author's attention.", output: findings,
  });
});
