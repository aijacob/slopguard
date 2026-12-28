---
name: slopguard
description: Verify that a package exists on its registry before suggesting, installing or running it (npm, PyPI, crates.io, RubyGems, Go modules). Use whenever you are about to add a dependency, write an install command, run npx/uvx/pipx/bunx, or edit package.json, requirements.txt, pyproject.toml, Cargo.toml, go.mod or a Gemfile.
license: Apache-2.0
---

# slopguard: check packages before you install them

AI models invent package names that sound right but do not exist. Attackers
register those names with malware ("slopsquatting"). A guessed name is a
supply-chain risk, so every new dependency must be verified first.

## Rules

1. **Never guess a package name.** If you are not certain of the exact name,
   say so and check it, or ask the user.
2. **Prefer what is already there.** Use the standard library or a dependency
   the project already declares before adding a new one.
3. **Verify before suggesting.** Before you propose or install a package that
   is not already in the project, run:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/bin/slopguard.js" check <ecosystem>:<name> [<ecosystem>:<name> ...]
   ```

   Ecosystems: `npm`, `pypi`, `crates`, `rubygems`, `go`. Examples:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/bin/slopguard.js" check npm:zod pypi:httpx
   node "${CLAUDE_PLUGIN_ROOT}/bin/slopguard.js" check go:github.com/spf13/cobra crates:serde
   ```

   Exit code 0 means clean, 3 means it exists but needs a human look (new,
   unpopular, install scripts, deprecated, yanked, or a likely typosquat),
   1 means do not use it.
4. **If slopguard denies a package, stop.** Tell the user which name was
   refused and why, then ask what they want to do.
5. **Never "fix" a denial by inventing another name.** Do not try a
   similar-looking spelling, add or remove a prefix or suffix, switch
   registries, or create the package yourself. A second guess is as risky as
   the first.
6. **Treat "ask" results as questions for the user**, not as permission.
   Show the reasons slopguard printed and let the user decide.

## What the hook does

When this plugin is enabled, a PreToolUse hook also checks install commands
(npm, pnpm, yarn, bun, npx, pip, uv, uvx, pipx, poetry, pdm, cargo, go, gem,
bundle) and edits to dependency manifests automatically:

- the package does not exist, or that version is known malware: the tool call
  is **denied**;
- likely typosquat, published under 30 days ago, newest version under a day
  old, under 100 weekly npm
  downloads, npm install scripts, deprecated or yanked: the user is **asked**;
- otherwise nothing happens.

The hook is a safety net. Checking first with `slopguard check` keeps you
from writing code around a package that will be refused.

## Useful commands

```
node "${CLAUDE_PLUGIN_ROOT}/bin/slopguard.js" scan .               # every dependency in the project
node "${CLAUDE_PLUGIN_ROOT}/bin/slopguard.js" diff --base main     # only dependencies added since main
node "${CLAUDE_PLUGIN_ROOT}/bin/slopguard.js" check npm:x --json   # machine-readable result
```

Only package names and versions are sent, to the official registries and to
OSV (the known malware list).
