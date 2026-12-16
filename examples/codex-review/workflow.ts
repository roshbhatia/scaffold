import { workflow, z } from "scaffold";

const workspace = z.object({ repo: z.string(), revision: z.string() });

export default workflow("codex-review", workspace, (run, workspace) =>
  run.agent("summarize-commit", {
    workspace,
    harness: "codex",
    prompt: "Inspect the latest Git commit. Return its exact subject and a one-sentence summary of the change.",
    output: z.object({ subject: z.string(), summary: z.string() }),
  }),
);
