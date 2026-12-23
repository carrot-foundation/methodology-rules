# Changelog

## 1.1.3 (2026-12-18)

- refactor(rule): share scale ticket reading finding metadata
- fix(rule): require manual review for unreadable scale ticket weights

## 1.1.2 (2026-12-18)

- fix(shared): satisfy lint for the OCR deadline changes
- fix(shared): reserve callback time from the Textract deadline
- fix(shared): bound Textract calls by the Lambda deadline
- fix(rule): preserve retries for transient document failures

## 1.1.1 (2026-12-14)

- fix(rule): preserve retries for transient document failures (#565)

## 1.1.0 (2026-12-09)

- Improve BOLD rule checks and make release retries predictable (#545)
- fix(rule): attribute the weighing plate format finding to the recycler
- fix(rule): default document divergence findings to the recycler
- fix(rule): accept sentence-case scale types in weighing
- feat(rule): store the compared net weights of a scale ticket mismatch
- feat(rule): let an approved exception waive the scale ticket for one waste generator
- fix(rule): ask the reader to confirm and correct divergences at the source
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- feat(rule): mark synthetic-accreditation findings and report expected values
- fix(rule): describe both causes of a missing scale ticket source
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- fix(shared): select accreditation metadata from the applicable period
- fix(rule): keep a partly unregistered layout list a configuration fault
- fix(rule): report an unmatched scale ticket as layout not recognized
- fix(rule): report unrecognised scale-ticket layouts as their own finding
- feat(rule): attach typed findings to non-passing rule results (#445)
- fix(rule): enforce staged input boundaries
- refactor(shared): name participant criteria precisely
- feat(rule): declare dry-run input criteria
- fix(shared): treat Weighbridge variants as equivalent in accreditation comparison
- feat(shared): accept "Weighbridge" as valid scale type alias
- fix(shared): resolve type errors from schema-first enum migration
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- refactor(shared): relax domain-specific enums to z.string() in shared document layer
- refactor(shared): align logger fields to pino convention and improve test idioms
- refactor(shared): enforce z.object across schema layers and fix review issues
- refactor(shared): apply review feedback across all layers
- refactor(shared): apply review feedback across all layers
- fix(rule): use custom issue code in weighing superRefine for Zod 4
- refactor(rule): add rule subject schemas for weighing and prevented-emissions
- refactor(shared): scope Bold document exports and add rule subject validation helper
- fix(shared): stabilize chunk 1 shared schema migration
- refactor(shared): migrate callers to layered document schemas

## 1.0.0 (2026-03-26)

- Initial versioned release
