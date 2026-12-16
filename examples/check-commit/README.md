# Check a commit

From the Scaffold checkout, run the example against HEAD.

```sh
nix run . -- start check-commit
```

[The workflow](workflow.ts) runs `git show --check` on a checkout of the pinned commit. A clean commit returns exit code zero and two log references. Copy the run ID printed at startup to see the output with `nix run . -- logs ID check-patch`. Pass `--repo ../my-project` to check another local repository.
