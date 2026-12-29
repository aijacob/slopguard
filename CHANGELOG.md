# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- The license is now Apache 2.0 instead of MIT, with a NOTICE file that credits Athul Iyju Jacob. Versions already released stay under MIT.
- **Known malware is denied.** The exact version you name, or the newest when you name none, is checked against the OpenSSF malicious packages list through OSV. One request covers every package. `chalk@5.6.1`, the hijacked release of September 2025, is refused; `chalk@5.6.2` is not. Turn it off with `malwareCheck: false`.
- **Fresh releases ask.** A version published less than a day ago needs a yes, since most hijacked releases are caught within hours. `minReleaseAgeDays` changes the wait, `0` turns it off, and pinning an older version skips it.
- Install scripts that download, decode or evaluate code get a louder message, and the loader files of the Shai-Hulud npm worm are denied.

### Fixed

- `scan` and `diff` no longer report packages of the same npm, yarn or pnpm workspace as missing (12 false denials in documenso).
- Go modules whose whole path is a host, such as `go.opencensus.io` and `go4.org`, are found.
- `check npm:name@version` now looks at that version.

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
