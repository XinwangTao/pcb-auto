# Security Policy

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

Use GitHub's private channel: **Security → Report a vulnerability**
(<https://github.com/XinwangTao/pcb-auto/security/advisories/new>). If that is unavailable,
email the maintainer at the address in [CITATION.cff](CITATION.cff).

Please include:

- what the issue is and which file / operation it affects (`core/ops.mjs`, `scripts/`, `mcp/`, `plugin/` …);
- a minimal reproduction (command, input file, exit code);
- the version / commit you tested (`git rev-parse --short HEAD`);
- whether it can be triggered by a **design file or upload** rather than by the operator.

## Scope

In scope:

- command / argument injection through design JSON, netlist or file names;
- path traversal in uploads, installers or the MCP server;
- the pipeline writing outside its run directory;
- secrets leaking into logs or generated documents.

Out of scope (by design, documented in [NOTICE.md](NOTICE.md)):

- **No board in this repository has been manufactured or electrically certified.**
  A wrong board produced by a wrong design is a design problem, not a vulnerability;
- running `run-all.ps1` on a machine where the EDA client is already compromised;
- denial of service caused by deliberately submitting huge or pathological designs
  (the concurrency / timeout guards are documented in [README.md](README.md#并发保护进程内闸门--全局锁--杀整棵进程树)).

## What we will do

We aim to acknowledge within 7 days. We will confirm the fix in the repository and credit you
unless you ask otherwise. There is no bug bounty.
