<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
    <img src=".github/assets/banner-light.png" alt="slopguard: checks every package before your AI agent installs or runs it. pip install reqeusts is denied, npm install lodahs asks, npm install lodash is ok." width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/aijacob/slopguard/actions/workflows/ci.yml"><img src="https://github.com/aijacob/slopguard/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-172033.svg" alt="License: Apache 2.0"></a>
  <img src="https://img.shields.io/badge/runtime%20dependencies-0-1E9E6E.svg" alt="Runtime dependencies: 0">
  <img src="https://img.shields.io/badge/node-%3E%3D20-172033.svg" alt="Node 20 or newer">
  <img src="https://img.shields.io/badge/Claude%20Code-plugin-FFB21E.svg" alt="Claude Code plugin">
</p>

<p align="center">
  <b>AI agents hallucinate package names, and attackers register them.<br>slopguard checks every package before your agent installs or runs it.</b>
</p>

<p align="center">
  <a href="#install">Install</a> &nbsp;&nbsp;
  <a href="#how-it-works">How it works</a> &nbsp;&nbsp;
  <a href="#what-it-checks">What it checks</a> &nbsp;&nbsp;
  <a href="#github-action">GitHub Action</a> &nbsp;&nbsp;
  <a href="#config">Config</a> &nbsp;&nbsp;
  <a href="#privacy">Privacy</a>
</p>

slopguard is a **Claude Code plugin** (a PreToolUse hook plus an Agent Skill), a **CLI** and a **GitHub Action**. It covers npm, PyPI, crates.io, RubyGems and Go modules, runs on Windows, macOS and Linux, and has zero runtime dependencies.

<p align="center">
  <img src=".github/assets/demo.png" alt="Terminal: slopguard check reports lodash ok, lodahs ask (typosquat and npm security placeholder), reqeusts deny (does not exist on PyPI), esbuild ask (postinstall script). Below, the PreToolUse hook returns a deny decision for pip install fastapi-turbo-middleware." width="100%">
</p>

Everything in that screenshot is real output from December 2026. npm has replaced `lodahs` with a security placeholder, which it does after removing a package for security reasons.

## Why this matters

Code-generating models often recommend packages that do not exist. If an attacker registers one of those names, the next agent that "remembers" it installs the attacker's code. Seth Larson, security developer-in-residence at the Python Software Foundation, named this **slopsquatting** ([The Register, April 2025](https://www.theregister.com/2025/04/12/ai_code_suggestions_sabotage_supply_chain/)).

- **It happens a lot.** Spracklen et al., *We Have a Package for You! A Comprehensive Analysis of Package Hallucinations by Code Generating LLMs* (USENIX Security 2025), generated 576,000 code samples with 16 models. On average at least 5.2% of packages suggested by commercial models and 21.7% by open-source models did not exist: 205,474 unique hallucinated names. ([arXiv:2406.10279](https://arxiv.org/abs/2406.10279), [USENIX](https://www.usenix.org/conference/usenixsecurity25/presentation/spracklen))
- **The names repeat, so they are worth registering.** When the researchers re-ran prompts that produced hallucinations ten times, 43% of the hallucinated packages came back every time ([The Register](https://www.theregister.com/2025/04/12/ai_code_suggestions_sabotage_supply_chain/)).
- **People install them.** Bar Lanyado (Lasso Security) published an empty package under a name models kept inventing, `huggingface-cli`, and saw about 30,000 downloads in three months ([Lasso Security](https://www.lasso.security/blog/ai-package-hallucinations), [Simon Willison's summary](https://simonwillison.net/2024/Apr/1/diving-deeper-into-ai-package-hallucinations/)).

Agents now run `npm install` and `pip install` on their own. slopguard puts a registry check between the guess and the install.

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/how-it-works-dark.png">
    <img src=".github/assets/how-it-works-light.png" alt="Flow: the agent wants to run an install command or edit a manifest. slopguard finds the packages, looks each one up on its official registry (cached for 24 hours) and runs its checks. Result: deny blocks the tool call, ask lets you decide in the permission prompt, silent leaves your normal permissions in charge." width="100%">
  </picture>
</p>

- **deny:** the package does not exist on its registry, or it is on your blocklist. The tool call is blocked and Claude is told: *"slopguard: &lt;name&gt; does not exist on &lt;registry&gt;. It is likely hallucinated. Do not create it or substitute a similar name; ask the user."*
- **ask:** the package exists but needs a human look. Every reason is listed in one permission prompt.
- **silent:** nothing is printed and no decision is made, so your normal Claude Code permissions apply. **slopguard never auto-approves anything.**

If a registry cannot be reached, slopguard lets the call through with a visible warning (or asks, with `"failClosed": true`). If anything inside the hook fails, it prints a one-line warning and steps aside. It never crashes your session.

## Install

### Claude Code plugin (recommended)

```text
/plugin marketplace add aijacob/slopguard
/plugin install slopguard@slopguard
```

This adds the hook and the `slopguard` skill. Node.js 20 or newer must be on your `PATH`.

### Claude Code project settings (no plugin)

```bash
npm install --save-dev @aijacob/slopguard
npx slopguard init --claude
```

`init --claude` adds the hook to `.claude/settings.json` and the skill to `.claude/skills/slopguard/SKILL.md`. Commit both so your whole team is covered.

### Codex, OpenCode, Cursor

```bash
npx -y @aijacob/slopguard init --codex      # AGENTS.md block (Codex)
npx -y @aijacob/slopguard init --opencode   # AGENTS.md block (OpenCode reads AGENTS.md)
npx -y @aijacob/slopguard init --cursor     # .cursor/rules/slopguard.mdc
npx -y @aijacob/slopguard init --all        # all of the above, plus Claude Code
```

These agents get the rules (verify before installing, never substitute a name) and the `slopguard check` command; only Claude Code gets the automatic hook. `init` is idempotent: running it twice changes nothing, it keeps your existing settings, and it only ever edits its own block inside `AGENTS.md`.

### CLI

The npm package is `@aijacob/slopguard` (the unscoped name belongs to an unrelated project). The command is `slopguard`.

```bash
npx -y @aijacob/slopguard check npm:zod pypi:httpx crates:serde rubygems:rails go:github.com/spf13/cobra
npx -y @aijacob/slopguard scan .
npx -y @aijacob/slopguard diff --base origin/main
```

| Command | What it does |
| --- | --- |
| `slopguard check <eco>:<name> [...] [--json]` | Check named packages. Ecosystems: `npm`, `pypi`, `crates`, `rubygems`, `go`. |
| `slopguard scan [path] [--json] [--no-lockfiles]` | Check every dependency in `package.json`, `requirements*.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod` and `Gemfile`, plus `package-lock.json`, `Cargo.lock`, `poetry.lock`, `uv.lock`, `Gemfile.lock` and `go.sum`. Skips `node_modules`, virtualenvs, build output and test fixture folders. |
| `slopguard diff --base <ref> [path] [--json]` | Check only the dependencies added since a git ref. |
| `slopguard init [--claude\|--codex\|--cursor\|--opencode\|--all]` | Install the hook, skill or agent rules. |
| `slopguard cache clear` | Delete cached registry lookups. |

Exit codes: `0` clean, `1` at least one deny, `3` ask-level findings only, `2` usage error.

## What the hook intercepts

**Shell commands** from the Bash and PowerShell tools that install or run packages:

| Ecosystem | Commands |
| --- | --- |
| npm | `npm install`/`i`/`add`, `npm exec`, `npm create`/`init <x>`, `npx`, `pnpm add`/`install`, `pnpm dlx`, `pnpx`, `pnpm create`, `yarn add`, `yarn global add`, `yarn dlx`, `yarn create`, `bun add`/`install`, `bunx`, `bun x`, `bun create` |
| PyPI | `pip`/`pip3`/`python -m pip install`, `uv add`, `uv pip install`, `uvx`, `uv tool install`/`run`, `pipx install`/`run`/`inject`, `poetry add`, `pdm add` |
| crates.io | `cargo add`, `cargo install` |
| Go | `go get`, `go install`, `go run <module>@<version>` |
| RubyGems | `gem install`, `bundle add` |

The parser understands `&&`, `||`, `;`, pipes, subshells, `$(...)` and backticks, here-docs fed to a shell, `sudo`, `env`, leading `VAR=value` assignments, flags anywhere, version specifiers (`pkg@1.2`, `@scope/pkg@^2`, `requests>=2.0`, `pkg==1.0`, `pkg[extra]`) and quotes. Text written to a file with a here-doc is not mistaken for a command.

It skips local paths, git and tarball URLs, `workspace:` and `file:` specs, and custom registries or indexes. npm aliases (`alias@npm:real`) are checked under the real name. `pip install -r file` checks the packages in that file. A bare `npm install` (or `yarn`, `pnpm install`, `bun install`, `uv sync`, `poetry install`, `bundle install`) checks only the dependencies added to the manifest since git `HEAD`. `npx tsc` is not checked when `tsc` is already installed locally.

**File edits** (Edit, Write, MultiEdit) on `package.json`, `requirements*.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod` and `Gemfile`: slopguard compares the old and new content and checks only the dependencies the edit adds. Changing a version of an existing dependency triggers no lookup.

## What it checks

| Check | Result | Ecosystems |
| --- | --- | --- |
| Package does not exist on its registry | **deny** | all |
| On your `blocklist` | **deny** | all |
| Known malware: this exact version is on the OpenSSF malicious packages list | **deny** | all |
| Install script starts a file used by the Shai-Hulud npm worm | **deny** | npm |
| Likely typosquat of a popular package: Damerau-Levenshtein distance up to 2 (names of 5+ characters), `-` `_` `.` swaps, added prefixes or suffixes such as `py-`, `python-`, `-js`, `-dev`, `-node`, and reordered words | ask, naming the likely intended package | npm, PyPI, crates.io, RubyGems |
| First published less than 30 days ago | ask | all |
| Newest version published less than a day ago, unless you pin an older one | ask | all |
| Fewer than 100 weekly downloads | ask | npm, crates.io |
| Latest npm version has a `preinstall`, `install` or `postinstall` script (text shown, up to 200 characters), with a louder message when it downloads, decodes or evaluates code | ask | npm |
| npm security placeholder (package removed by npm) | ask | npm |
| Deprecated or yanked | ask | npm, PyPI, crates.io, RubyGems, Go (`// Deprecated:`) |

Notes and limits:

- **Known malware** comes from the [OpenSSF malicious packages](https://github.com/ossf/malicious-packages) list through [OSV](https://osv.dev). slopguard asks about the version you name (`chalk@5.6.1`, `requests==2.31.0`, every version in a lockfile), or the newest when you name none. One request covers all packages, and answers are kept for an hour. A list only knows what someone has reported.
- **Fresh releases:** most hijacked releases of 2025 and 2026 were pulled within hours, so a one-day wait avoids them. For npm packages with many downloads the date comes from the newest tarball.
- **Workspaces:** `scan` and `diff` skip packages that live in the same npm, yarn or pnpm workspace.
- **Download counts** come only from free, reliable APIs: npm (`api.npmjs.org`, weekly) and crates.io (`recent_downloads`, last 90 days, scaled to a week). PyPI, RubyGems and the Go proxy have no comparable per-package figure, so that check is skipped there.
- **Typosquat lists** hold the top 5,000 packages for npm, PyPI and crates.io and the top 100 for RubyGems; sources are in [data/SOURCES.md](data/SOURCES.md). Go has no reliable top-module list, so **typosquat detection is skipped for Go**. A package on the list is never flagged, and npm or crates.io packages with 10,000+ weekly downloads are exempt.
- Go standard library imports and relative modules are exempt. Modules matching `GOPRIVATE` or `GONOPROXY` (or `goPrivate` in the config) are skipped, and a custom `GOPROXY` is used when set.
- Names are normalized before lookup: PEP 503 for PyPI, case-encoding for the Go proxy, `-`/`_` equivalence for crates.io. npm lookups keep the exact case, because some legacy npm packages are mixed case.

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
      - uses: aijacob/slopguard@v0.1.0
        with:
          fail-on: deny   # deny (default), ask or never
          comment: true   # one summary comment, updated in place on re-runs
```

The Action runs `slopguard diff` against the pull request's base commit, annotates the manifest lines it flags, writes a job summary, and keeps a single PR comment up to date instead of posting a new one on every run. A clean pull request with no earlier report gets no comment at all.

It needs only `contents: read` and `pull-requests: write`. On pull requests from forks the token is read-only, so the comment is skipped with a warning while annotations and the job summary still appear. Inputs: `fail-on`, `comment`, `base`, `path`, `github-token`. Outputs: `decision`, `findings`. It uses the Node.js already installed on GitHub-hosted runners and needs no setup step.

## Config

Optional `.slopguard.json` in your project (found by walking up from the working directory):

```json
{
  "allowlist": ["npm:@acme/internal-ui", "my-private-tool"],
  "blocklist": ["pypi:requestes"],
  "minAgeDays": 30,
  "minWeeklyDownloads": 100,
  "minReleaseAgeDays": 1,
  "malwareCheck": true,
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
| `minReleaseAgeDays` | `1` | Ask when the newest version is younger than this. `0` turns it off. |
| `malwareCheck` | `true` | Ask OSV whether a version is known malware. |
| `failClosed` | `false` | When a registry cannot be reached: `false` lets the call through with a warning, `true` asks. |
| `disabledEcosystems` | `[]` | Any of `npm`, `pypi`, `crates`, `rubygems`, `go`. |
| `goPrivate` | `[]` | Extra Go module globs to treat as private. |

An invalid file or field prints a warning and falls back to the default. Environment variables: `SLOPGUARD_CONFIG` points at a config file elsewhere, `SLOPGUARD_DISABLE=1` turns the hook off, `SLOPGUARD_CACHE_DIR` moves the cache.

Lookups are cached in the OS cache folder (`%LOCALAPPDATA%\slopguard` on Windows, `~/Library/Caches/slopguard` on macOS, `$XDG_CACHE_HOME/slopguard` or `~/.cache/slopguard` on Linux): 24 hours for packages that exist, 1 hour for ones that do not. Every request has a 4-second timeout, and lookups run concurrently.

## Privacy

slopguard sends **only package names and versions**. Names go to the official registries: `registry.npmjs.org`, `api.npmjs.org`, `pypi.org`, `crates.io`, `rubygems.org` and `proxy.golang.org` (or your `GOPROXY`). Names and versions of packages that exist there also go to `api.osv.dev`, the known malware list; set `"malwareCheck": false` to leave it out. No code, file contents, prompts, paths or telemetry leave your machine. The GitHub Action also talks to the GitHub API to post its comment.

## Programmatic use

```js
import { checkTargets, createCache, CONFIG_DEFAULTS } from '@aijacob/slopguard';

const outcome = await checkTargets([{ ecosystem: 'npm', name: 'left-pad' }], {
  config: { ...CONFIG_DEFAULTS },
  cache: createCache(),
});
console.log(outcome.decision); // "allow", "ask" or "deny"
```

## Development

```bash
npm test                              # unit tests, network fully mocked
SLOPGUARD_LIVE=1 npm run test:live    # opt-in tests against the real registries
npm run update-top-packages           # refresh data/top-*.json from the documented sources
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Every API endpoint and documentation page this project relies on is listed in [docs/REFERENCES.md](docs/REFERENCES.md).

## License

[Apache 2.0](LICENSE). Made by [Athul Iyju Jacob](https://github.com/aijacob).

**Using slopguard in your own project?** If you share it or something built on it, keep the [NOTICE](https://github.com/aijacob/slopguard/blob/main/NOTICE) file with it, as the license asks. A visible credit is optional and always welcome:

```md
[![Made with slopguard](https://img.shields.io/badge/made_with-slopguard-172033)](https://github.com/aijacob/slopguard)
```
