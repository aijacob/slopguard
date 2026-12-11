<!-- slopguard:start -->
## Dependencies: verify before you install (slopguard)

AI models invent package names, and attackers register them. Before you
suggest, install or run any package that is not already a dependency of this
project, confirm it exists:

```
{{SLOPGUARD}} check <ecosystem>:<name>
```

Ecosystems: npm, pypi, crates, rubygems, go. Example:
`{{SLOPGUARD}} check npm:zod pypi:httpx`.

- Never guess a package name. Prefer the standard library or a dependency the
  project already has.
- Exit code 1 (deny): the package does not exist or is blocklisted. Stop and
  ask the user. Never substitute a similar-looking name or create the package.
- Exit code 3 (ask): it exists but is new, unpopular, deprecated, yanked, runs
  install scripts or looks like a typosquat. Show the reasons to the user and
  let them decide.
- Exit code 0: clean.
<!-- slopguard:end -->
