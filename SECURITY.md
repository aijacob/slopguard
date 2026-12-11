# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/aijacob/slopguard/security/advisories/new)
for this repository. Include a description, steps to reproduce, and the
impact you expect. You should get an acknowledgement within 7 days.

Please do not open a public issue for a vulnerability until a fix is released.

## In scope

- A command or manifest edit that installs a package without slopguard
  checking it, where the README says it is intercepted (a parser bypass).
- A way to make the hook auto-approve a tool call, or to make it crash the
  session.
- Anything that sends data other than package names, or sends it anywhere
  other than the official registries (and the GitHub API, for the Action).
- Cache poisoning that turns a missing package into "exists".

## Out of scope

- Typosquats that are not caught by the documented heuristics. These are
  welcome as regular issues or pull requests with a test case.
- A malicious package that exists, is old and popular, and has no install
  script. slopguard is a hallucination and slopsquatting filter, not a
  malware scanner; pair it with your usual dependency review.

## Supported versions

Only the latest release receives fixes.
