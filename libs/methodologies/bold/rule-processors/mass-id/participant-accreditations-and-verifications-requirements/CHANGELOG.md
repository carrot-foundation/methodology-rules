# Changelog

## 1.1.0 (2026-12-09)

- fix(rule): ask the reader to confirm and correct divergences at the source
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- fix(rule): cover missing evidence in guidance and every duplicate integrator
- feat(rule): mark synthetic-accreditation findings and report expected values
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- fix(rule): evaluate accreditation periods at audit run time
- feat(rule): evaluate accreditation periods at the mass date
- feat(rule): attach typed findings to non-passing rule results (#445)
- fix(rule): validate every role a participant holds in Rule 4 (#425)
- fix(rule): scope the Rule 4 description to the actors it checks (#424)
- refactor(shared): name participant criteria precisely
- feat(rule): declare dry-run input criteria
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- refactor(shared): relax domain-specific enums to z.string() in shared document layer
- refactor(shared): scope Bold document exports and add rule subject validation helper
- fix(shared): stabilize chunk 1 shared schema migration
- refactor(shared): migrate callers to layered document schemas

## 1.0.0 (2026-03-26)

- Initial versioned release
