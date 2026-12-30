# Changelog

## 1.1.1 (2026-12-30)

- fix(rule): align cancellation finding with validation order
- fix(rule): retain cancellation alongside missing-field findings
- fix(rule): reject cancelled MassIDs in qualifications

## 1.1.0 (2026-12-09)

- feat(rule): show the sent type and subtype as evidence of two findings
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- feat(rule): mark synthetic-accreditation findings and report expected values
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- feat(rule): attach typed findings to non-passing rule results (#445)
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- refactor(shared): relocate MeasurementUnit to shared types
- refactor(rule): add rule subject schemas for weighing and prevented-emissions
- refactor(shared): scope Bold document exports and add rule subject validation helper

## 1.0.0 (2026-03-26)

- Initial versioned release
