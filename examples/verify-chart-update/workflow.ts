import { workflow, z } from "scaffold";

const workspace = z.object({
  repo: z.string(),
  revision: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
});
const input = z.object({
  candidate: workspace,
  check: z.array(z.string()).min(1),
  upstream: workspace,
  chart: z.string().min(1),
  repositoryUrl: z.url(),
  version: z.string().min(1),
  packageTarget: z.string(),
});
const finding = z.object({ file: z.string(), behavior: z.string() });

export default workflow("verify-chart-update", input, async (run, change) => {
  const [check, archive, review] = await Promise.all([
    run.exec("check-candidate", { workspace: change.candidate, argv: change.check }),
    run.exec("read-package", {
      target: change.packageTarget, workspace: change.upstream,
      argv: ["helm", "show", "chart", change.chart, "--repo", change.repositoryUrl, "--version", change.version],
    }),
    run.agent("review-upstream", {
      harness: "claude", workspace: change.upstream, output: z.array(finding),
      input: { chart: change.chart, version: change.version },
      prompt: "Read the released chart templates. Identify hook or resource-ordering behavior that affects offline rendering. Cite the template path for each finding.",
    }),
  ]);
  for (const result of [check, archive]) {
    if (result.exitCode !== 0) throw Error(`Command exited ${result.exitCode}. See ${result.stderr}`);
  }
  return { check, archive, review };
});
