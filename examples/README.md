# Workflow examples

| Workflow | What it does | Worker requirements |
| --- | --- | --- |
| [check-commit.ts](check-commit.ts) | Runs `git show --check` at the pinned revision and returns references to its logs. | Git |
| [package-info.ts](package-info.ts) | Reads the root `package.json` through Strands and returns its name and version. | Git, Ask and one [optional provider](../extras/README.md) |
| [review.ts](review.ts) | Runs two reviewers in parallel, then passes their findings to a synthesis step. | Claude, OpenCode and two review skills. [Target setup](../README.md#run-locally) |
| [verify-chart-update.ts](verify-chart-update.ts) | Checks a candidate commit, inspects a Helm package on a selected worker, and reviews upstream templates. | Helm, Claude and two repository bindings. [Chart setup and input](../README.md#verify-a-chart-update) |

## Run the command example

Start in the Scaffold checkout. Enter `nix develop` and run `npm ci` and `npm run build`. Keep the [local Temporal service](../README.md#run-locally) running. The following commands bind this checkout to the worker and pin the input to its current commit.

```sh
mkdir -p .scaffold/examples
node --input-type=module <<'JS'
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const dir = resolve(".scaffold/examples");
writeFileSync(dir + "/worker.json", JSON.stringify({
  target: "examples",
  state: dir + "/state",
  repositories: { example: process.cwd() },
  harnesses: ["strands"],
  strandsAsk: {},
}));
JS
printf '{"repo":"example","revision":"%s"}\n' "$(git rev-parse HEAD)" > .scaffold/examples/input.json
```

Build the bundle and start its worker.

```sh
node dist/cli.js build examples/check-commit.ts .scaffold/examples/check-commit.bundle.json
node dist/cli.js worker .scaffold/examples/check-commit.bundle.json --config .scaffold/examples/worker.json
```

In another shell, from the checkout, submit the workflow and read its result.

```sh
node dist/cli.js run .scaffold/examples/check-commit.bundle.json --target examples --input .scaffold/examples/input.json > .scaffold/examples/run.json
id=$(node -p 'require("./.scaffold/examples/run.json").workflowId')
node dist/cli.js result "$id"
node dist/cli.js inspect "$id"
```

A clean commit returns `exitCode: 0` and two log references. Open the matching attempt directory under `.scaffold/examples/state/` to read stdout or stderr.

## Run the provider example

Reuse the same worker configuration and input. In the worker shell, install and validate an [optional provider](../extras/README.md). Set `ASK_PROVIDER` to its name before starting the worker. This example uses `fm` on an Apple Silicon Mac.

```sh
node dist/cli.js build examples/package-info.ts .scaffold/examples/package-info.bundle.json
ASK_PROVIDER=fm node dist/cli.js worker .scaffold/examples/package-info.bundle.json --config .scaffold/examples/worker.json
```

Submit from the other shell.

```sh
node dist/cli.js run .scaffold/examples/package-info.bundle.json --target examples --input .scaffold/examples/input.json > .scaffold/examples/package-run.json
id=$(node -p 'require("./.scaffold/examples/package-run.json").workflowId')
node dist/cli.js result "$id"
```

With Scaffold 0.1.0 checked out, the expected result is `{"name":"scaffold","version":"0.1.0"}`. To run on Linux, select `opencode` and its model in the worker configuration as shown in `extras/`. The workflow source and bundle are the same.
