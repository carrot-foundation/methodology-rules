# Changelog

## 1.1.0 (2026-12-09)

- feat(shared): label catalog evidence in PT-BR and cite the labels in guidance
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- feat(rule): mark synthetic-accreditation findings and report expected values
- fix(shared): map Tobacco subtype to CDM 8.3
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- feat(rule): attach typed findings to non-passing rule results (#445)
- fix(rule): lower regional waste classification similarity threshold to 0.85
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- refactor(shared): relax domain-specific enums to z.string() in shared document layer
- refactor(shared): apply review feedback across all layers
- refactor(rule): add rule subject schemas for weighing and prevented-emissions
- refactor(shared): scope Bold document exports and add rule subject validation helper
- refactor(shared): migrate callers to layered document schemas

## 1.0.0 (2026-03-26)

- Initial versioned release
