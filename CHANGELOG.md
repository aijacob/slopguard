# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-11

### Added

- Claude Code plugin: PreToolUse hook for Bash, PowerShell, Edit, Write and MultiEdit, plus the `slopguard` Agent Skill.
- Registry checks for npm, PyPI, crates.io, RubyGems and the Go module proxy: existence (deny), typosquat, age, weekly downloads, npm install scripts, npm security placeholders, deprecated and yanked releases (ask).
- Command parser for npm, pnpm, yarn, bun, npx, pip, uv, uvx, pipx, poetry, pdm, cargo, go, gem and bundle, including chained commands, `sudo`, env assignments, subshells and version specifiers.
- Manifest diffing for `package.json`, `requirements*.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod` and `Gemfile`; lockfile reading for `scan`.
- CLI: `check`, `scan`, `diff`, `init`, `hook`, `cache clear`.
- GitHub Action with PR annotations, job summary and a single updatable PR comment.
- Adapters for Codex and OpenCode (`AGENTS.md`) and Cursor (`.cursor/rules/slopguard.mdc`).
- Bundled top-package lists (npm, PyPI, crates.io: 5,000 each; RubyGems: 100) and the script that regenerates them.
- Shell parsing handles redirections inside words (`npm i x>log`), here-docs (bodies fed to `bash`/`sh` are checked, text written to files is ignored) and scopes `cd` to its subshell.
- `scan` and `diff` skip test fixture folders (`fixtures`, `__fixtures__`, `testdata`).
- Brand assets: logo, icon, README banner, diagram, terminal demo and social preview in `.github/assets/`.

[Unreleased]: https://github.com/aijacob/slopguard/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/aijacob/slopguard/releases/tag/v0.1.0
