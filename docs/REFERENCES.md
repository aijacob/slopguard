# References

Every external interface slopguard depends on, with where it was verified.
Endpoints were checked against live responses on 2026-12-11; the recorded
responses used by the unit tests are in `test/fixtures/registry/`.

## Claude Code

| Topic | Source | What slopguard relies on |
| --- | --- | --- |
| Hooks reference | https://code.claude.com/docs/en/hooks (docs.claude.com/en/docs/claude-code/hooks redirects here) | PreToolUse stdin fields (`tool_name`, `tool_input`, `cwd`, `hook_event_name`, `tool_use_id`); matcher syntax (`Edit\|Write` is an exact list, other characters make a regex); Bash `tool_input.command`; Write `file_path`, `content`; Edit `file_path`, `old_string`, `new_string`, `replace_all`; exit 0 with JSON on stdout; exit 2 blocks; other exit codes are non-blocking errors; default command hook timeout 600 s |
| PreToolUse decision control | https://code.claude.com/docs/en/hooks#pretooluse-decision-control | `hookSpecificOutput.hookEventName = "PreToolUse"`, `permissionDecision` (`allow` skips the permission prompt, `deny` blocks and shows the reason to Claude, `ask` prompts the user and shows them the reason), `permissionDecisionReason`, `additionalContext`. Top-level `decision`/`reason` are deprecated for this event |
| Hook JSON output | https://code.claude.com/docs/en/hooks#json-output | Print only the JSON object on stdout; `systemMessage` is a warning shown to the user; strings capped at 10,000 characters |
| PowerShell tool | https://code.claude.com/docs/en/tools-reference#powershell-tool | PreToolUse hooks receive the PowerShell command in `tool_input.command`, same fields as Bash; match `Bash\|PowerShell` |
| Silence is not approval | https://code.claude.com/docs/en/hooks ("How a hook resolves") | Exit 0 with no output means no decision: the normal permission flow applies |
| Exec form and shell form | https://code.claude.com/docs/en/hooks#exec-form-and-shell-form | Shell form needs `"${CLAUDE_PLUGIN_ROOT}"` quoted; `node` plus a script path works on every platform |
| Plugin manifest | https://code.claude.com/docs/en/plugins/manifest-reference | `.claude-plugin/plugin.json` fields; default `skills/` and `hooks/hooks.json` locations; `hooks.json` needs the top-level `"hooks"` wrapper; `${CLAUDE_PLUGIN_ROOT}`; a top-level `bin/` is put on the Bash tool's `PATH` |
| Marketplace | https://code.claude.com/docs/en/plugins/marketplace-reference | `.claude-plugin/marketplace.json` with `name`, `owner`, `plugins`; relative source `"./"` |
| Skills | https://code.claude.com/docs/en/skills#frontmatter-reference | `SKILL.md` frontmatter (`name`, `description`, `license`); `${CLAUDE_PLUGIN_ROOT}` is substituted in plugin skill content |
| Validation | `claude plugin validate .` (Claude Code 2.1.345) | Plugin and marketplace manifests pass |

## Package registries

| Registry | Endpoint | Notes |
| --- | --- | --- |
| npm version document | `https://registry.npmjs.org/<name>/latest` | Scoped names are encoded as `@scope%2Fname`. Gives `version`, `scripts`, `deprecated`, `gypfile`. 404 body `"Not Found"` |
| npm abbreviated packument | `https://registry.npmjs.org/<name>` with `Accept: application/vnd.npm.install-v1+json` | Used only to confirm a 404 on `/latest`. Docs: https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md |
| npm full packument | `https://registry.npmjs.org/<name>` | `time.created` (first publish). Can be several MB for popular packages, so it is fetched only when weekly downloads are under 50,000 |
| npm downloads | `https://api.npmjs.org/downloads/point/last-week/<name>` | Scoped names work unencoded. 404 body `{"error":"package <name> not found"}`. Docs: https://github.com/npm/registry/blob/main/docs/download-counts.md |
| PyPI JSON API | `https://pypi.org/pypi/<normalized>/json` | `info.version`, `info.yanked`, `info.yanked_reason`, `releases[*][*].upload_time_iso_8601` and `yanked`. 404 body `{"message": "Not Found"}`. Docs: https://docs.pypi.org/api/json/ |
| PyPI name normalization | PEP 503 | https://peps.python.org/pep-0503/#normalized-names |
| crates.io | `https://crates.io/api/v1/crates/<name>` | Requires a `User-Agent` header (requests without one get 403). `crate.created_at`, `recent_downloads` (90 days), `max_stable_version`, `versions[*].yanked`. 404 body `{"errors":[{"detail":"crate \`x\` does not exist"}]}`. Observed directly: no `User-Agent` gives 403. Usage policy: https://crates.io/policies (links the Data Access Policy at https://crates.io/data-access, which did not load from the build sandbox) |
| RubyGems gem | `https://rubygems.org/api/v1/gems/<name>.json` | 404 body `This rubygem could not be found.` Docs: https://guides.rubygems.org/rubygems-org-api/ |
| RubyGems versions | `https://rubygems.org/api/v1/versions/<name>.json` | Oldest `created_at` is the first publish date |
| Go module proxy | `https://proxy.golang.org/<module>/@latest`, `/@v/list`, `/@v/<version>.info`, `/@v/<version>.mod` | Module paths are case-encoded (`A` becomes `!a`). Not found is 404 or 410 with a plain-text body. A package path inside a module is resolved by trying each prefix. Docs: https://go.dev/ref/mod#goproxy-protocol |
| Go private modules | `GOPRIVATE`, `GONOPROXY`, `GOPROXY` | https://go.dev/ref/mod#private-modules |

## Top-package sources

See [data/SOURCES.md](../data/SOURCES.md).

## GitHub

| Topic | Source |
| --- | --- |
| Composite actions | https://docs.github.com/en/actions/sharing-automations/creating-actions/creating-a-composite-action |
| Workflow commands (annotations, escaping) | https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands |
| Issue comments API (PR comments) | https://docs.github.com/en/rest/issues/comments. Create, update and list accept `pull-requests: write` / `read` |

## Research cited in the README

| Claim | Source |
| --- | --- |
| 576,000 samples, 16 models, at least 5.2% (commercial) and 21.7% (open-source) hallucinated packages, 205,474 unique names | Spracklen et al., USENIX Security 2025, https://arxiv.org/abs/2406.10279 |
| "Slopsquatting" coined by Seth Larson (PSF); 43% of hallucinated names repeated in all ten re-runs | The Register, 2025-04-12, https://www.theregister.com/2025/04/12/ai_code_suggestions_sabotage_supply_chain/ |
| `huggingface-cli` placeholder package, about 30,000 downloads in three months | Lasso Security, https://www.lasso.security/blog/ai-package-hallucinations ; Simon Willison, https://simonwillison.net/2024/Apr/1/diving-deeper-into-ai-package-hallucinations/ |
