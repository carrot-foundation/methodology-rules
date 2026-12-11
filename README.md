# Carrot Methodology Rules

[![CI](https://img.shields.io/github/actions/workflow/status/carrot-foundation/methodology-rules/check-and-deploy.yaml)](https://github.com/carrot-foundation/methodology-rules/actions)
[![codecov](https://codecov.io/gh/carrot-foundation/methodology-rules/graph/badge.svg?token=47NVQS688Z)](https://codecov.io/gh/carrot-foundation/methodology-rules)
[![License: LGPL-3.0](https://img.shields.io/badge/License-LGPL%20v3-blue.svg)](https://github.com/carrot-foundation/methodology-rules/blob/main/LICENSE)

Open-source rule processors that power the [Carrot dMRV](https://docs.carrot.eco/docs/concepts/dmrv) (digital Measurement, Reporting and Verification) pipeline. Each rule processor validates a specific aspect of supply chain data against a [Methodology Verification Framework](https://docs.carrot.eco/docs/methodologies), producing deterministic, auditable verification results that underpin the issuance of environmental credits.

## How It Works

```mermaid
flowchart LR
    A[Supply Chain Data] --> B[MassID Documents]
    B --> C[Rule Processors]
    C --> D{All Rules Pass?}
    D -->|Yes| E[Certificate Issued]
    D -->|No| F[Verification Failed]
    E --> G[Credit Tokenization]
```

Every methodology in the Carrot Network has three layers:

| Layer                                          | What                                                                       | Where                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **Methodology**                                | Scientific foundation (e.g., UNFCCC CDM)                                   | [docs.carrot.eco](https://docs.carrot.eco/docs/methodologies)                         |
| **MvF** (Methodology Verification Framework)   | Specification translating the methodology into concrete verification rules | [docs.carrot.eco](https://docs.carrot.eco/docs/methodologies/concepts/mvf)            |
| **MvA** (Methodology Verification Application) | Open-source rule processors implementing the MvF                           | **This repository** · [docs](https://docs.carrot.eco/docs/methodologies/concepts/mva) |

Rule processors are the core units of the MvA. Each one evaluates [MassID](https://docs.carrot.eco/docs/concepts/mass-ids) documents — digital records tracking material type, weight, and chain of custody — and returns `PASSED`, `FAILED`, or `REVIEW_REQUIRED` with a traceable explanation.

## Project Structure

```text
methodology-rules/
├── apps/methodologies/          # Lambda applications for BOLD Carbon and BOLD Recycling
├── libs/
│   ├── methodologies/bold/
│   │   └── rule-processors/     # Shared BOLD rule processors
│   │       └── mass-id/         #   MassID verification rules
│   └── shared/                  # Shared libraries across methodologies
├── tools/                       # CLI tooling
│   ├── rule-runner-cli/         #   Run rules locally against test data
│   ├── document-extractor-cli/  #   Extract data from documents
│   ├── mass-id-generator-cli/   #   Emit the MassID event data the docs site syncs
│   └── versioning/              #   Rule version management
└── scripts/                     # Build & generation scripts
```

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) v24.14.1 (see `.nvmrc`)
- [pnpm](https://pnpm.io/) (version pinned by `packageManager` in `package.json`)

### Installation

```bash
pnpm install --frozen-lockfile
```

In a new Git worktree, select the repository's pinned tools and run `/bin/sh scripts/setup-worktree.sh`.
To delegate dependency and hook setup to a host tool, set `WORKTREE_SETUP_HELPER` to its executable
name on `PATH` or an absolute path. The script calls `status --worktree <root> --json` first. A
successful response with `{"state":"skipped"}` selects portable setup. Otherwise it runs
`start --worktree <root> --wait` and returns the helper's result. An unset or unavailable helper
selects portable setup. The post-merge hook also runs this script. To delegate setup from that
hook, export `WORKTREE_SETUP_HELPER` in the environment that runs Git.

### Common Commands

```bash
# Testing
pnpm test <project-name>            # Test a single project
pnpm test:affected                   # Test only changed projects
pnpm test:all                        # Test all projects

# Linting & type-checking
pnpm lint <project-name>             # Lint a single project
pnpm lint:affected                   # Lint changed projects (read-only)
pnpm lint:affected:fix               # Lint changed projects and auto-fix them
pnpm ts <project-name>              # Type-check a single project

# Building
pnpm build-lambda <project-name>     # Build a Lambda package
pnpm build-lambda:affected           # Build only changed Lambdas

# Run a single test file
pnpm nx test <project-name> --testFile=<relative-path>
```

Use the validation plan to preview the Nx projects selected for each check.

```bash
node scripts/resolve-affected-projects.cjs --base origin/main --head HEAD
node scripts/resolve-affected-projects.cjs --base origin/main --run
```

Use a clean checkout with `--head`, or omit it to include uncommitted changes. The fast local run lints and type-checks
the owning projects for project-only changes and runs tests for all affected projects.
Workspace-level changes keep the full Nx affected selection. The plan's `ci` lists also
show affected dependent lint and type checks, E2E, Lambda builds and deployment targets.
The repository's affected lint, type-check and test gate still applies before delivery.

### Tooling

```bash
pnpm run-rule <args>                 # Run a rule locally against test data
pnpm generate:event-data             # Emit MassID event data to dist/methodology-event-data
```

#### Rule Runner Outcomes and Exit Codes

The `run` command uses the same exit codes for a single document and for a batch supplied with `--input-file`.

| Outcome                   | Default text                                    | `--json`                                                         | Exit code |
| ------------------------- | ----------------------------------------------- | ---------------------------------------------------------------- | --------- |
| Passed                    | `Status: ✓ PASSED`                              | `resultStatus: "PASSED"`                                         | `0`       |
| Requires review           | `Status: ⚠ REVIEW_REQUIRED`                     | `resultStatus: "REVIEW_REQUIRED"`                                | `0`       |
| Rule failed               | `Status: ✗ FAILED`                              | `resultStatus: "FAILED"`                                         | `1`       |
| Document processing error | `Outcome: NOT_EVALUATED` with the error message | An object with `outcome: "NOT_EVALUATED"` and an `error` message | `1`       |

In batch mode, any failed rule or processing error makes the entire command exit `1`. Evaluated items wrap the rule output in `result`, so their status is at `result.resultStatus`. Each item carries `auditDocumentId`, `auditedDocumentId`, and `methodologyExecutionId` in JSON. The text error line includes the methodology execution ID in brackets. Command setup and batch output-writing errors also exit `1` and are logged at command level.

Batch mode writes the following files under `tools/rule-runner-cli/logs/` when there are entries to include.

- `review-required-<timestamp>.json` for `REVIEW_REQUIRED` results.
- `rule-failures-<timestamp>.json` for `FAILED` results.
- `rule-errors-<timestamp>.json` for document processing errors. Use `--output-failures` to choose another path for this file.

Shell scripts that need the output from a failed run should handle exit code `1` explicitly and use the printed outcome to distinguish an evaluated failure from a processing error. With `--json`, these objects are printed alongside logs.

#### Rule Runner Dry Runs

Use one processor-path mode per dry run.

Supply `AUDIT_URL` and `SMAUG_API_GATEWAY_ASSUME_ROLE_ARN` through shell variables or an operator-managed `--env-file`. The tracked test configuration is deliberately non-routable.

```bash
# Local mode: runs the processor from the supplied path against an explicit dataset.
pnpm run-rule dry-run libs/methodologies/bold/rule-processors/mass-id/privacy-flags --data-set-name TEST --document-id <massid-document-id>

# Registered mode: resolves the processor against the supplied methodology.
pnpm run-rule dry-run libs/methodologies/bold/rule-processors/mass-id/document-manifest-data --methodology-slug bold-carbon-organic --document-id <massid-document-id>
```

#### MassID Event Data

`tools/mass-id-generator-cli` emits the canonical MassID example the docs site publishes: an events manifest, one request payload per event and one attribute dictionary per event other than the create document and the actors, and a `waste-classification.json` (each accepted MassID subtype with the CDM code `regional-waste-classification` expects, `null` when none is mapped, and every Ibama code with its description and CDM code), once for `bold-recycling` and once for `bold-carbon`.

```bash
pnpm generate:event-data             # writes dist/methodology-event-data/
```

The example's content comes from one authored table, `tools/mass-id-generator-cli/src/mass-id-catalog.ts`; the waste classification comes from `SUBTYPE_TO_CDM_CODE_MAP` and `WASTE_CLASSIFICATION_CODES` in `libs/shared/methodologies/bold/utils`. Privacy flags are read from the privacy-flags rule's own tables, so they cannot drift from the rule. Output is deterministic: the same source produces the same bytes. The emitter does not remove files a previous run left behind: delete `dist/methodology-event-data` before re-running.

The `test-e2e` target runs these rule lambdas against the catalog and expects `PASSED`: `composting-cycle-timeframe`, `driver-identification`, `drop-off-at-recycler`, `hauler-identification`, `mass-id-qualifications`, `privacy-flags`, `processor-identification`, `project-period-limit`, `recycler-identification`, `regional-waste-classification`, `vehicle-identification`, `waste-origin-identification`. When an intended rule change makes one fail, the published example is out of date: update the catalog. `mass-id-qualifications` also checks `measurementUnit` and `currentValue`, which the published create body does not carry; the test document supplies them. The test document also places every address in Brazil and carries each catalog attachment's label and privacy flag but no file, and the suite runs on the real clock because `project-period-limit` reads it: once the Recycled event's date is before 1 January of the previous UTC year the suite fails, and the remedy is to move every date in the catalog forward by one shared interval.

Rules it does not run, and why:

| Rule                                                        | Needs                                                |
| ----------------------------------------------------------- | ---------------------------------------------------- |
| `geolocation-and-address-precision`                         | the audit and accreditation document graph           |
| `mass-id-sorting`                                           | the audit and accreditation document graph           |
| `participant-accreditations-and-verifications-requirements` | the audit and accreditation document graph           |
| `prevented-emissions`                                       | the audit and accreditation document graph           |
| `weighing`                                                  | the audit and accreditation document graph           |
| `no-conflicting-certificate-or-credit`                      | certificate, credit order and MassID audit documents |
| `document-manifest-data`                                    | attachment bytes                                     |
| `waste-mass-is-unique`                                      | the audit API over the network                       |

`version-and-sync.yaml` runs the generator on each push to `main` (unless the head commit message contains `[skip ci]`) and uploads the tree as the `methodology-event-data` artifact of that run. The `rules-manifest-updated` dispatch to the docs repo carries the run id.

## Rule Processor Design

Every rule processor follows a standardized pattern:

1. **`loadDocument()`** — Fetches the documents needed for evaluation
2. **`getRuleSubject()`** — Extracts the specific data elements to evaluate
3. **`evaluateResult()`** — Applies verification logic, returns `PASSED`, `FAILED`, or `REVIEW_REQUIRED`

Complex processors may override `process()` with custom document loading and evaluation logic.

### Schema Layering

Every rule processor follows a standardized validation flow:

1. Load raw documents
2. Build a rule subject
3. Validate the rule subject schema (`validateRuleSubjectOrThrow`)
4. Evaluate business logic

Document schemas are organized in 5 layers:

- **Envelope** (`LoadedDocumentEnvelopeSchema`) — wrapper for loaded documents
- **Inbound** (`InboundDocumentSchema`) — boundary contract, looseObject
- **Normalized** (`DocumentSchema`) — `z.object()` (default), strips unknown fields on parse
- **Domain** (`BoldDocumentSchema`, `MassID*Schema`) — methodology-specific
- **Rule** (`*RuleSubjectSchema`) — exact contract per rule

Enums use const-object + `z.enum()` pattern with `.extract()` / `.literal()` for narrower layers.

Design principles:

- **Fidelity** — Mirrors the MvF specification exactly
- **Traceability** — Every result links back to source data
- **Determinism** — Same input always produces the same output
- **Standard compliance** — Follows [Carrot dMRV Standard](https://docs.carrot.eco/docs/concepts/dmrv) requirements

### Evidence freshness and credit eligibility

For the `Others (if organic)` subtype, `prevented-emissions` uses the methodology's configured
carbon fraction when available. Otherwise it looks for a valid characterization for the waste
generator and local waste code, including the reported carbon fraction and moisture. A pickup
date on or before the analysis date plus two years satisfies the freshness check.

`project-period-limit` separately checks that the Recycled event falls on or after January 1 UTC
of the calendar year before the rule runs. A late report can supply the missing fraction after
the Recycled event has aged out of the eligibility window.

## Contributing

Contributions are welcome. Before starting work:

1. Read the [MvA Developer Guide](https://docs.carrot.eco/docs/methodologies/guides/mva-developer-guide) to understand the verification model
2. Follow the [processor development guide](.agents/skills/create-rule/SKILL.md) for the current layout and registration steps
3. Run the [canonical quality gate](AGENTS.md#commands) and check the coverage results in CI
4. Follow [Conventional Commits](https://www.conventionalcommits.org/) for all commit messages

### Public surface check

Run `node scripts/check-public-surface.mjs HEAD` from the repository root to check the tracked tree
at `HEAD`. To check staged files, pass the tree ID returned by `git write-tree`. The check reads
the baseline, paths and blobs from that tree, including paths covered by ignore rules.
It uses the system Git executable at `/usr/bin/git` on Linux and macOS.
Findings carry paths and rule IDs. A successful check prints the tree ID and the baseline digest.
Exit code `1` means a policy violation or a stale baseline entry. Exit code `2` means the check
could not establish a verdict. Run the synthetic cases with `node --test scripts/check-public-surface.test.mjs`.

The check detects common credential formats, private network and workspace links, and
organization repository references outside the public set. Loopback URLs for local development
and tests are allowed. The migration baseline in
`scripts/public-surface-baseline.json` pins outstanding references by path, rule, line fingerprint
and occurrence count. Remove entries when their references are removed. Carrot Engineering owns
the baseline. For a publication decision, invoke an independently reviewed copy of the checker
by its absolute path from the candidate repository. Pass the candidate commit or tree ID first
and an independently approved policy file as the second argument. Downstream integration changes
retire compatibility entries and documentation cleanup retires document references.
Credential findings have no baseline exception.

## Documentation

- [Carrot Documentation](https://docs.carrot.eco) — Full platform documentation
- [Methodology Overview](https://docs.carrot.eco/docs/methodologies) — How methodologies work
- [MvA Developer Guide](https://docs.carrot.eco/docs/methodologies/guides/mva-developer-guide) — Guide for rule processor developers
- [dMRV Standard](https://docs.carrot.eco/docs/concepts/dmrv) — Digital Measurement, Reporting and Verification

## License

This project is licensed under the [LGPL-3.0](LICENSE).
