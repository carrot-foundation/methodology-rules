# Changelog

## 1.2.2 (2026-12-22)

- fix(rule): review conflicting Brazilian states on manifest addresses
- fix(rule): pass the event description to the waste matcher
- fix(rule): restrict MTR weight fallback to one row with the event code

## 1.2.1 (2026-12-18)

- fix(shared): bound Textract calls by the Lambda deadline

## 1.2.0 (2026-12-16)

- fix(rule): compare city and state when the generator street is blank
- feat(rule): retry empty MTR tax IDs with rendered OCR

## 1.1.8 (2026-12-15)

- Read more manifest evidence and review near-miss dates (#597)

## 1.1.7 (2026-12-14)

- Fail a manifest whose waste code differs from the event (#600)

## 1.1.6 (2026-12-14)

- Preserve manifest audit comparisons for every attachment (#572)
- Compare manifest issue dates in the recycler’s time zone (#562)

## 1.1.5 (2026-12-14)

- Flag invalid declared manifest issue dates (#582)

## 1.1.4 (2026-12-11)

- fix(rule): accept an accredited highway address that differs only in format

## 1.1.3 (2026-12-11)

- fix(rule): stop empty rule result details from breaking related-document reads

## 1.1.2 (2026-12-11)

- fix(rule): ignore differing street types and show city similarity in address review

## 1.1.1 (2026-12-10)

- fix(shared): match addresses despite split km digits and OCR I/l swaps

## 1.1.0 (2026-12-09)

- Improve BOLD rule checks and make release retries predictable (#545)
- fix(rule): default document divergence findings to the recycler
- fix(rule): confine CDF issue-year tolerance to complete reads
- fix(rule): accept CDF numbers without the issue year
- fix(rule): accept blank MTR transport dates and low-confidence driver names
- fix(rule): compare the manifest address state in normalized form
- refactor(rule): look up the extracted city words in a set
- fix(rule): keep a read plate under review and prove receipt only with a CDF
- feat(rule): accept an MTR without receipt when its CDF proves it, and a blank or illegible plate
- fix(rule): match the manifest city by its words and keep a blank Municipio blank
- fix(shared): match highway addresses given as a km stretch or with no-number markers
- feat(rule): report the local date and timezone a date comparison used
- refactor(rule): share the blank MTR field observation and the sinfat hauler fixture
- feat(rule): accept a blank MTR driver name when Pick-up justifies the missing driver
- feat(rule): accept an MTR transport date up to 7 days before Pick-up and observe a blank one
- fix(shared): only accept a blank label bounded by printed text on its own page
- feat(rule): tell a blank document field apart from a low-confidence read
- refactor(rule): group the MTR date observation entries
- refactor(rule): build the MTR date observation entries from one template
- feat(rule): observe MTR dates that differ inside the accepted window
- refactor(rule): share the exact issue date comparison between MTR and CDF
- feat(rule): widen the MTR transport and receiving date windows
- feat(rule): record which manifest fields were read with low confidence
- fix(rule): keep the lower bound to MTR and to a row that fits the weighing
- fix(rule): fail a weighing more than 20% below the manifest quantity
- fix(rule): ignore a blank or non-UF document state in the address match
- fix(rule): leave a zero street number out of the event address
- feat(shared): fill MTR fields OCR missed from the PDF's visible text layer
- fix(rule): compare the largest matching manifest row against the weighing
- fix(rule): ask the reader to confirm and correct divergences at the source
- fix(rule): treat MassID as masculine in the PT-BR finding copy
- feat(rule): mark synthetic-accreditation findings and report expected values
- fix(rule): correct finding catalog copy and drop tautological checks
- feat(rule): export a PT-BR finding catalog from the rule declarations
- fix(rule): report a manifest attachment matching no layout as layout not recognized
- fix(rule): skip manifest cross-validation only when nothing was read reliably
- fix(rule): cross-validate readable manifest fields when one field is unreadable
- fix(shared): recover MTR and CDF fields from cropped and tilted manifest photos
- feat(rule): support approved recycling manifest exceptions (#448)
- feat(rule): attach typed findings to non-passing rule results (#445)
- refactor(shared): rename Bold types with domain prefix and migrate to schema-first
- refactor(shared): relocate MeasurementUnit to shared types
- refactor(shared): relax domain-specific enums to z.string() in shared document layer
- refactor(shared): scope Bold document exports and add rule subject validation helper
- refactor(shared): migrate callers to layered document schemas

## 1.0.0 (2026-03-26)

- Initial versioned release
