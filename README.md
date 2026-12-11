# slopguard

[![CI](https://github.com/aijacob/slopguard/actions/workflows/ci.yml/badge.svg)](https://github.com/aijacob/slopguard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen.svg)
![Node >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)

**AI agents hallucinate package names, and attackers register them. slopguard checks every package before your agent installs or runs it.**

slopguard is a Claude Code plugin (PreToolUse hook plus an Agent Skill), a CLI, and a GitHub Action. It covers npm, PyPI, crates.io, RubyGems and Go modules, and has zero runtime dependencies.

```text
$ slopguard check npm:lodash npm:lodahs pypi:reqeusts npm:esbuild
ok   npm:lodash
ASK  npm:lodahs
       lodahs is 1 edit away from the popular package lodash. It may be a typosquat; did you mean lodash?
       lodahs is an npm security placeholder (0.0.1-security); npm removed the original package, usually for malware.
DENY pypi:reqeusts
       slopguard: reqeusts does not exist on PyPI. It is likely hallucinated. Do not create it or substitute a similar name; ask the user.
ASK  npm:esbuild
       esbuild@0.28.2 runs code at install time (postinstall: node install.js).
slopguard: 4 packages checked: 1 deny, 2 ask, 1 ok.
```

That output is real (December 2026): npm has replaced `lodahs` with a security placeholder, which is what npm does after removing a malicious package.

## Why this matters

Code-generating models regularly recommend packages that do not exist. If an attacker registers one of those names, the next agent that "remembers" it installs malware. Seth Larson, security developer-in-residence at the Python Software Foundation, named this **slopsquatting** ([The Register, April 2025](https://www.theregister.com/2025/04/12/ai_code_suggestions_sabotage_supply_chain/)).

- **It happens a lot.** Spracklen et al., *We Have a Package for You! A Comprehensive Analysis of Package Hallucinations by Code Generating LLMs* (USENIX Security 2025), generated 576,000 code samples with 16 models. On average at least 5.2% of packages suggested by commercial models and 21.7% by open-source models did not exist, giving 205,474 unique hallucinated names. ([arXiv:2406.10279](https://arxiv.org/abs/2406.10279), [USENIX](https://www.usenix.org/conference/usenixsecurity25/presentation/spracklen))
- **The names repeat, so they are worth squatting.** When the researchers re-ran prompts that produced hallucinations ten times, 43% of the hallucinated packages came back every time ([The Register](https://www.theregister.com/2025/04/12/ai_code_suggestions_sabotage_supply_chain/)).
- **People do install them.** Bar Lanyado (Lasso Security) published an empty package under a name models kept inventing, `huggingface-cli`, and saw about 30,000 downloads in three months ([Lasso Security](https://www.lasso.security/blog/ai-package-hallucinations), [Simon Willison's summary](https://simonwillison.net/2024/Apr/1/diving-deeper-into-ai-package-hallucinations/)).

Agents now run `npm install` and `pip install` on their own. slopguard puts a check between the guess and the install.

## Install

### Claude Code (plugin, recommended)

```text
/plugin marketplace add aijacob/slopguard
/plugin install slopguard@slopguard
```

This adds the PreToolUse hook and the `slopguard` skill. Node.js 20 or newer must be on your `PATH`.

### Claude Code (project settings, no plugin)

```bash
npm install --save-dev @aijacob/slopguard
npx slopguard init --claude
```

`init --claude` adds the hook to `.claude/settings.json` and the skill to `.claude/skills/slopguard/SKILL.md`. Commit both so your team gets them.

### Codex, OpenCode, Cursor and other agents

```bash
npx -y @aijacob/slopguard init --codex      # AGENTS.md block (Codex)
npx -y @aijacob/slopguard init --opencode   # AGENTS.md block (OpenCode reads AGENTS.md)
npx -y @aijacob/slopguard init --cursor     # .cursor/rules/slopguard.mdc
npx -y @aijacob/slopguard init --all        # everything, including Claude Code
```

These agents get the rules (verify before installing, never substitute a name) and the `slopguard check` command. Only Claude Code gets the automatic hook. `init` is idempotent: running it twice changes nothing, and it only edits the slopguard block inside an existing `AGENTS.md`.

### CLI

```bash
npx -y @aijacob/slopguard check npm:zod pypi:httpx crates:serde rubygems:rails go:github.com/spf13/cobra
npx -y @aijacob/slopguard scan .                  # every dependency in every manifest (and lockfile)
npx -y @aijacob/slopguard diff --base origin/main # only dependencies added since a ref
```

| Command | What it does |
| --- | --- |
| `slopguard check <eco>:<name> [...] [--json]` | Check named packages. Ecosystems: `npm`, `pypi`, `crates`, `rubygems`, `go`. |
| `slopguard scan [path] [--json] [--no-lockfiles]` | Check every dependency in `package.json`, `requirements*.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Gemfile`, plus `package-lock.json`, `Cargo.lock`, `poetry.lock`, `uv.lock`, `Gemfile.lock` and `go.sum`. |
| `slopguard diff --base <ref> [path] [--json]` | Check only dependencies added since a git ref. |
| `slopguard init [--claude\|--codex\|--cursor\|--opencode\|--all]` | Install the hook, skill or agent rules. |
| `slopguard cache clear` | Delete cached lookups. |

Exit codes: `0` clean, `1` at least one deny, `3` ask-level findings only, `2` usage error.

The npm package is published as `@aijacob/slopguard` because the unscoped name `slopguard` belongs to an unrelated project. The command is still `slopguard`.

## What the hook intercepts

**Shell commands** (Bash and PowerShell tools) that install or run packages:

| Ecosystem | Commands |
| --- | --- |
| npm | `npm install/i/add`, `npm exec`, `npm create`/`init <x>`, `npx`, `pnpm add/install`, `pnpm dlx`, `pnpx`, `pnpm create`, `yarn add`, `yarn global add`, `yarn dlx`, `yarn create`, `bun add/install`, `bunx`, `bun x`, `bun create` |
| PyPI | `pip`/`pip3`/`python -m pip install`, `uv add`, `uv pip install`, `uvx`, `uv tool install/run`, `pipx install/run/inject`, `poetry add`, `pdm add` |
| crates.io | `cargo add`, `cargo install` |
| Go | `go get`, `go install`, `go run <module>@<version>` |
| RubyGems | `gem install`, `bundle add` |

The parser understands `&&`, `||`, `;`, pipes, subshells and `$(...)`, `sudo`, `env`, leading `VAR=value` assignments, flags anywhere, version specifiers (`pkg@1.2`, `@scope/pkg@^2`, `requests>=2.0`, `pkg==1.0`, `pkg[extra]`) and quotes. It skips local paths, git and tarball URLs, `workspace:` and `file:` specs, custom registries and indexes. npm aliases (`alias@npm:real`) are checked under the real name. `pip install -r file` checks the packages in that file. A bare `npm install` (or `yarn`, `pnpm install`, `bun install`, `uv sync`, `poetry install`, `bundle install`) checks the dependencies added to the manifest since git `HEAD`. `npx tsc` is not checked when `tsc` is already installed locally.

**File edits** (Edit, Write, MultiEdit) on `package.json`, `requirements*.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod` and `Gemfile`: slopguard diffs the old and new content and checks only the dependencies the edit adds.

## What it checks

| Check | Result | Ecosystems |
| --- | --- | --- |
| Package does not exist on its registry | **deny** | all |
| On your `blocklist` | **deny** | all |
| Likely typosquat of a popular package (Damerau-Levenshtein distance up to 2 for names of 5+ characters, `-`/`_`/`.` swaps, prefixes and suffixes like `py-`, `python-`, `-js`, `-dev`, `-node`, and reordered words) | ask, naming the likely intended package | npm, PyPI, crates.io, RubyGems |
| First published less than 30 days ago | ask | all |
| Fewer than 100 weekly downloads | ask | npm, crates.io |
| Latest npm version has `preinstall`, `install` or `postinstall` (script text shown, up to 200 characters) | ask | npm |
| npm security placeholder (malware removed) | ask | npm |
| Deprecated or yanked | ask | npm, PyPI, crates.io, RubyGems, Go (`// Deprecated:`) |

Any deny means the tool call is denied. Otherwise any ask shows you every reason in one permission prompt. Otherwise slopguard stays silent and makes no decision, so your normal Claude Code permissions apply: **slopguard never auto-approves anything.**

Notes and limits:

- **Popularity data** exists only where a reliable free API does: npm (`api.npmjs.org` weekly downloads) and crates.io (`recent_downloads`, last 90 days, scaled to a week). PyPI, RubyGems and the Go proxy have no comparable free per-package figure, so that check is skipped there.
- **Typosquat lists** are the top 5,000 packages for npm, PyPI and crates.io and the top 100 for RubyGems, from the sources in [data/SOURCES.md](data/SOURCES.md). Go has no reliable top-package source, so **typosquat detection is skipped for Go**. A package already on the list is never flagged, and npm or crates.io packages with 10,000+ weekly downloads are exempt from the typosquat check.
- Go standard library imports (no dot in the first path element) and relative modules are exempt. Modules matching `GOPRIVATE` or `GONOPROXY` (or `goPrivate` in the config) are skipped. A custom `GOPROXY` is used when set.
- Names are normalized before lookup: PEP 503 for PyPI, case-encoding for the Go proxy, `-`/`_` equivalence for crates.io. npm lookups keep the exact case because some legacy npm packages are mixed case.

## Config

Optional `.slopguard.json` in the project (found by walking up from the working directory):

```json
{
  "allowlist": ["npm:@acme/internal-ui", "my-private-tool"],
  "blocklist": ["pypi:requestes"],
  "minAgeDays": 30,
  "minWeeklyDownloads": 100,
  "failClosed": false,
  "disabledEcosystems": ["go"],
  "goPrivate": ["git.acme.com/*"]
}
```

| Key | Default | Meaning |
| --- | --- | --- |
| `allowlist` | `[]` | Skip all checks. `eco:name` for one ecosystem, `name` for all. |
| `blocklist` | `[]` | Always deny. |
| `minAgeDays` | `30` | Ask when a package is younger than this. |
| `minWeeklyDownloads` | `100` | Ask when weekly downloads are below this (npm, crates.io). |
| `failClosed` | `false` | When a registry cannot be reached: `false` allows with a visible warning, `true` asks. |
| `disabledEcosystems` | `[]` | Any of `npm`, `pypi`, `crates`, `rubygems`, `go`. |
| `goPrivate` | `[]` | Extra Go module globs to treat as private. |

An invalid file or field prints a warning and falls back to the default. `SLOPGUARD_CONFIG=/path/file.json` points at a config elsewhere, `SLOPGUARD_DISABLE=1` turns the hook off, `SLOPGUARD_CACHE_DIR` moves the cache.

Lookups are cached under the OS cache directory (`%LOCALAPPDATA%\slopguard` on Windows, `~/Library/Caches/slopguard` on macOS, `$XDG_CACHE_HOME/slopguard` or `~/.cache/slopguard` on Linux): 24 hours for packages that exist, 1 hour for ones that do not. Every request has a 4 second timeout and lookups run concurrently. If anything inside the hook fails, it prints a one-line warning and lets the tool call continue; it never crashes your session.

## GitHub Action

```yaml
name: slopguard
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  slopguard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: aijacob/slopguard@v0
        with:
          fail-on: deny   # deny (default) | ask | never
          comment: true   # one summary comment, updated in place on re-runs
```

The Action runs `slopguard diff` against the pull request's base commit, annotates the manifest lines it flags, writes a job summary, and keeps a single PR comment up to date instead of posting a new one each run. A clean pull request with no earlier report gets no comment. It needs only `contents: read` and `pull-requests: write`. On pull requests from forks the token is read-only, so the comment is skipped with a warning; annotations and the job summary still appear. Inputs: `fail-on`, `comment`, `base`, `path`, `github-token`. Outputs: `decision`, `findings`.

The Action uses the Node.js that GitHub-hosted runners already have (20 or newer) and needs no install step.

## Privacy

slopguard sends **only package names**, and **only to the official registries**: `registry.npmjs.org`, `api.npmjs.org`, `pypi.org`, `crates.io`, `rubygems.org` and `proxy.golang.org` (or your `GOPROXY`). No code, file contents, prompts, paths or telemetry leave your machine. The Action additionally talks to the GitHub API to post its comment.

## Programmatic use

```js
import { checkTargets, createCache, CONFIG_DEFAULTS } from '@aijacob/slopguard';

const outcome = await checkTargets([{ ecosystem: 'npm', name: 'left-pad' }], {
  config: { ...CONFIG_DEFAULTS },
  cache: createCache(),
});
console.log(outcome.decision); // "allow" | "ask" | "deny"
```

## Development

```bash
npm test                       # unit tests, network fully mocked
SLOPGUARD_LIVE=1 npm run test:live   # opt-in tests against the real registries
npm run update-top-packages    # refresh data/top-*.json from the documented sources
```

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and [docs/REFERENCES.md](docs/REFERENCES.md) for every API endpoint and doc page this project relies on.

## License

[MIT](LICENSE) © 2026 Athul Iyju Jacob
