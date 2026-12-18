# Changelog

## 1.2.5 (2026-12-14)

- Evaluate recycler GPS in the intermediate address band (#587)

## 1.2.4 (2026-12-11)

- Accept approved recycler address equivalences in the geolocation rule (#595)

## 1.2.3 (2026-12-11)

- fix(rule): accept an accredited highway address that differs only in format

## 1.2.2 (2026-12-11)

- fix(rule): evaluate every geolocation event (#561)

## 1.2.1 (2026-12-10)

- fix(rule): pass geolocation when event has no coordinates and address matches textually

## 1.2.0 (2026-12-10)

- fix(rule): read GPS exceptions from the recycler's linked accreditation
- feat(rule): report REVIEW_REQUIRED to the audit API

## 1.1.0 (2026-12-09)

- fix(rule): compare the address state in normalized form
- fix(rule): ask the reader to confirm and correct divergences at the source
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- feat(rule): mark synthetic-accreditation findings and report expected values
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- feat(rule): attach typed findings to non-passing rule results (#445)
- refactor(shared): name participant criteria precisely
- feat(rule): declare dry-run input criteria
- refactor(rule): collapse similarity switches into one helper
- refactor(rule): move stateless processor helpers into the helpers file
- refactor(rule): drop section divider comments from result-comment constants
- refactor(rule): move stateless helpers out of processor class
- refactor(rule): extract address-with-coordinates and waste-generator skip helpers
- refactor(rule): collapse evaluateGpsData return sites via gpsResult builder
- refactor(rule): extract evaluateAddressSimilarity helper
- refactor(rule): inline trivial calculateDistance wrappers
- refactor(rule): extract phrase helpers from result-comment templates
- fix(rule): honor isMatch numeric token gate in no-event-coordinates path
- refactor(rule): simplify geolocation-and-address-precision processor and tests
- refactor(rule): lazy pickGpsComment to avoid eager interpolation with undefined
- refactor(rule): prepare geolocation-and-address-precision for optional coordinates
- feat(rule): add no-event-coordinates result comments
- feat(shared): add ENABLE_REVIEW_REQUIRED flag for geodesic distance rule
- fix(shared): resolve type errors from schema-first enum migration
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- refactor(shared): relax domain-specific enums to z.string() in shared document layer
- refactor(rule): add rule subject schemas for weighing and prevented-emissions
- refactor(shared): scope Bold document exports and add rule subject validation helper
- fix(shared): stabilize chunk 1 shared schema migration
- refactor(shared): migrate callers to layered document schemas

## 1.0.0 (2026-03-26)

- Initial versioned release
