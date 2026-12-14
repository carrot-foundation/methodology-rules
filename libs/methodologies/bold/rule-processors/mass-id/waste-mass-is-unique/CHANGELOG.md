# Changelog

## 1.2.1 (2026-12-14)

- fix(rule): reject duplicate MassIDs from either audit query (#558)

## 1.2.0 (2026-12-11)

- feat(shared): tag findings with a report section in the finding catalog

## 1.1.0 (2026-12-09)

- Compare waste codes when checking duplicate MassIDs (#535)
- fix(rule): ask the reader to confirm and correct divergences at the source
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- feat(rule): attach typed findings to non-passing rule results (#445)
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- refactor(shared): relax domain-specific enums to z.string() in shared document layer
- refactor(rule): add rule subject schemas for weighing and prevented-emissions
- refactor(shared): scope Bold document exports and add rule subject validation helper
- refactor(shared): migrate callers to layered document schemas

## 1.0.0 (2026-03-26)

- Initial versioned release
