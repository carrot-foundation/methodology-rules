# Changelog

## 1.1.1 (2026-12-18)

- fix(rule): prefer weighing for tied values before sorting

## 1.1.0 (2026-12-09)

- Improve BOLD rule checks and make release retries predictable (#545)
- fix(rule): ask the reader to confirm and correct divergences at the source
- feat(shared): label catalog evidence in PT-BR and cite the labels in guidance
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- fix(rule): cover missing evidence in guidance and every duplicate integrator
- feat(rule): mark synthetic-accreditation findings and report expected values
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- feat(rule): attach typed findings to non-passing rule results (#445)
- refactor(shared): name participant criteria precisely
- feat(rule): declare dry-run input criteria
- fix(rule): include events at the sorting timestamp when selecting the prior value
- fix(rule): select MassID sorting prior value event by timestamp not array index
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- refactor(shared): relax domain-specific enums to z.string() in shared document layer
- refactor(shared): align logger fields to pino convention and improve test idioms
- refactor(shared): enforce z.object across schema layers and fix review issues
- refactor(rule): add rule subject schemas for weighing and prevented-emissions
- refactor(shared): scope Bold document exports and add rule subject validation helper
- refactor(shared): migrate callers to layered document schemas

## 1.0.0 (2026-03-26)

- Initial versioned release
