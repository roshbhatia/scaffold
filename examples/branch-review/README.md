# Review a branch before opening a pull request

From your feature worktree, run the first review and open its result.

```sh
scaffold review --base origin/main
scaffold tui --last
```

Select **patch** and press **l** to read Git’s diagnostics. Fix a reported line in your editor, return to the dashboard, and press **n**. Scaffold captures your edit for the new run, including changes you have yet to stage. Press **Esc** to browse both runs.

For a repository with a test suite, add its existing check to `scaffold.review.json` at the root. This example runs the Go package tests.

```json
{ "check": ["go", "test", "./..."] }
```

Press **a** to add your configured Ask reviewer. Select **reviewer** and press **t** to ask a follow-up about the snapshot. Use `/exit` to return to the dashboard.
