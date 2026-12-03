---
name: methodology-registry
description: Use when editing rules.config.ts, methodology application metadata, generated rule READMEs, Codecov rule flags or rule manifests.
---

# Update the rule registry

The authored methodology registries are `libs/methodologies/bold-carbon/rules/src/rules.config.ts`
and `libs/methodologies/bold-recycling/rules/src/rules.config.ts`. Application metadata lives in
`src/rule-definition.ts` in the corresponding deployable application. The processor's public
finding declarations feed the finding catalog.

After changing a registry, run the same generators as the release workflow:

```sh
pnpm generate:readmes
pnpm generate:methodology-readmes
pnpm generate:manifest
```

- `generate:readmes` writes per-rule READMEs under `apps/methodologies/bold-carbon/` and
  `apps/methodologies/bold-recycling/`, plus `codecov.yml`. Run it from a checkout with full Git
  history so the contributor sections can use each processor's commit history.
- `generate:methodology-readmes` writes the READMEs under the methodology registry packages.
- `generate:manifest` writes `dist/methodology-rules-manifest.json` and
  `dist/methodology-rules-finding-catalog.json`. The release workflow publishes both in the
  `methodology-rules-manifest` artifact.

Review generated diffs and commit tracked outputs with their inputs. Maintain the legacy BOLD
READMEs under `apps/methodologies/bold/` separately.
