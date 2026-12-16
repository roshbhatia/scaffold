import { workflow, z } from "scaffold";

const workspace = z.object({ repo: z.string(), revision: z.string() });
const metadata = z.object({ name: z.string().min(1), version: z.string().min(1) });

export default workflow("package-info", workspace, async (run, workspace) => {
  return run.agent("read-package", {
    harness: "strands",
    workspace,
    prompt: 'Call read_file with {"path":"package.json"}. Return the name and version fields from the file.',
    output: metadata,
  });
});
