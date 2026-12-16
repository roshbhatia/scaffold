# Read package metadata

[The workflow](workflow.ts) asks a Strands agent to read the root package.json from a pinned Git commit and return its name and version. Install an [Ask provider](../../extras/README.md) in the worker shell. From the Scaffold checkout, run one of these commands for the provider you installed.

```sh
nix run . -- start package-info --provider fm
nix run . -- start package-info --provider opencode --model opencode/mimo-v2.6-flash-free
```

For the Scaffold checkout the expected value is `{"name":"scaffold","version":"0.1.0"}`. Open `nix run .`, select the run, press **Enter**, then press **t** on **read-package** to ask a follow-up.
