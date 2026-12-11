# Contributing to slopguard

Thanks for helping. A few ground rules keep slopguard small and trustworthy.

## Principles

- **Zero runtime dependencies.** Node.js 20+ standard library and global `fetch` only. Dev tooling is fine if it is not shipped.
- **Never block on our own bugs.** The hook must never crash a session. Internal errors become a one-line warning and no decision.
- **Never auto-approve.** A clean result is silence, so the user's normal permission rules apply.
- **Only package names leave the machine**, and only to official registries.
- **Cross-platform.** Windows, macOS and Linux. Hooks run as `node <path>`; no shell scripts.
- **Verified sources only.** New registry endpoints go in [docs/REFERENCES.md](docs/REFERENCES.md) with a link to the docs or a recorded real response. New top-package sources go in [data/SOURCES.md](data/SOURCES.md).

## Setup

```bash
git clone https://github.com/aijacob/slopguard
cd slopguard
npm test
```

There is nothing to install.

## Tests

- `npm test` runs every unit test with the network fully mocked. Registry tests use responses recorded from the real APIs in `test/fixtures/registry/`.
- `SLOPGUARD_LIVE=1 npm run test:live` hits the real registries. Run it before a release.
- Adding a command form? Add a row to the table in `test/parse-command.test.js`.
- Adding a typosquat rule? Add true positives **and** make sure the popular-package true negatives still pass.

## Refreshing the top-package data

```bash
npm run update-top-packages            # all ecosystems
node scripts/update-top-packages.mjs npm pypi
```

Commit the regenerated `data/top-*.json` and update the date in `data/SOURCES.md`.

## Pull requests

- One topic per PR, with tests.
- Plain language in docs and messages, no em dashes.
- Describe how you tested on at least one OS, and note anything you could not test.
