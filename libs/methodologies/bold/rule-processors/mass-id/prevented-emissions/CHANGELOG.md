# Changelog

## 1.3.1 (2026-12-14)

- Select the carbon characterization valid at collection (#588)

## 1.3.0 (2026-12-11)

- feat(shared): tag findings with a report section in the finding catalog

## 1.2.0 (2026-12-10)

- feat(rule): report REVIEW_REQUIRED to the audit API

## 1.1.1 (2026-12-09)

- fix(rule): classify Ibama 19 08 12 as CDM 8.7D with carbon fraction 0.09

## 1.1.0 (2026-12-09)

- feat(rule): support textiles in BOLD Carbon
- feat(rule): support pulp, paper and cardboard in BOLD Carbon
- feat(rule): show the Ibama code as evidence when the carbon fraction is unavailable
- feat(rule): show the sent type and subtype as evidence of two findings
- fix(rule): ask the reader to confirm and correct divergences at the source
- feat(rule): add the remaining author-defined 8.7D carbon fractions
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- feat(rule): mark synthetic-accreditation findings and report expected values
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- feat(rule): attach typed findings to non-passing rule results (#445)
- refactor(shared): name participant criteria precisely
- feat(rule): declare dry-run input criteria
- feat(rule): resolve Others (if organic) carbon fraction via tiered fallback (#410)
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- fix(rule): type annotate throwIfMissing assertion helper
- fix(rule): derive remainder actor type from ActorType
- refactor(shared): align logger fields to pino convention and improve test idioms
- refactor(shared): enforce z.object across schema layers and fix review issues
- refactor(shared): apply review feedback across all layers
- refactor(shared): apply review feedback across all layers
- fix(rule): capture validated subject and add error logging in prevented-emissions
- refactor(rule): add rule subject schemas for weighing and prevented-emissions
- refactor(shared): scope Bold document exports and add rule subject validation helper
- refactor(shared): migrate callers to layered document schemas

## 1.0.0 (2026-03-26)

- Initial versioned release
