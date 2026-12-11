# Top-package data sources

`data/top-<ecosystem>.json` holds the popular package names the typosquat
check compares against. Regenerate with `npm run update-top-packages`
(script: `scripts/update-top-packages.mjs`). Each JSON file records its own
`generated` date, `source` and `url`.

| File | Names | Generated | Source |
| --- | --- | --- | --- |
| `top-npm.json` | 5,000 | 2026-12-11 | [npm-high-impact](https://github.com/wooorm/npm-high-impact) 1.14.0, `lib/top-download.js`: npm packages sorted by downloads, maintained by Titus Wormer. Read from the package tarball on the npm registry. Its readme warns that download counts can be gamed, so a small number of entries may not be genuinely popular. |
| `top-pypi.json` | 5,000 | 2026-12-11 | [top-pypi-packages](https://hugovk.dev/top-pypi-packages/) by Hugo van Kemenade (`top-pypi-packages.min.json`, last_update 2026-12-01): a monthly dump of the most-downloaded PyPI packages. The file names its data source as ClickHouse. |
| `top-crates.json` | 5,000 | 2026-12-11 | crates.io API, `GET /api/v1/crates?sort=downloads&per_page=100` (all-time downloads), paged slowly (one request per 1.1 seconds, with a `User-Agent`) to respect the [crates.io usage policy](https://crates.io/policies) on automated access. |
| `top-rubygems.json` | 100 | 2026-12-11 | [rubygems.org/stats](https://rubygems.org/stats): the official most-downloaded list. RubyGems publishes only the top 100 (the old `/api/v1/downloads/top.json` endpoint now returns 410 Gone). |
| Go | none | | No reliable, documented top-module list exists for Go, so typosquat detection is skipped for Go modules. |

All four sources are public and free. Only package names are stored.
