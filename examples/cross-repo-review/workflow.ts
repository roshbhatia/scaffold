import { workflow, z } from "scaffold";

export default workflow("cross-repo-review", z.object({ question: z.string() }), (run, { question }) =>
  run.agent("review", {
    harness: "codex",
    workspaces: run.repositories,
    prompt: question,
    input: { repositories: run.repositories.map(({ repo }) => repo) },
    output: z.string(),
  }),
);
