# Ask a question across repositories

From the Scaffold checkout, ask Codex to compare the committed code in two local repositories. Each alias names a subdirectory in the agent’s working directory.

```sh
echo '{"question":"How does the client call the API, and which files define that contract?"}' |
  scaffold start ./examples/cross-repo-review --repo api=../api --repo client=../client --input -
```

The [workflow](workflow.ts) passes the run’s repository pins to one read-only agent step. Inspect the run to see the exact commit selected for each checkout. Supply another `--repo` to include another repository.
