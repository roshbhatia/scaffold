# Check a package tag

From the Scaffold checkout, check whether a local Git repository has a tag for the version in its committed `package.json`.

```sh
scaffold start ./examples/package-tag --repo .
```

The [workflow](workflow.ts) reads the manifest at HEAD, validates its `version` as a string, and passes the resulting tag name to Git. For a package at version `0.1.0` with no matching local tag, the result is `{"tag":"v0.1.0","exists":false}`. Use `--repo ../my-project` to check another package.
