# Synthetic export contract

[prior.csv](prior.csv) is a trusted starting list. [incoming.csv](incoming.csv) is the next delivery. [export.json](export.json) describes both. Each [case](cases.json) replaces the listed top-level fields of the incoming record. Lists and nested objects replace the prior value in full. Only the control case changes the target from `007` to `7`.

## How to read the records

1. Compare the raw UTF-8 bytes with each declared file digest. Use the exact SKU string, including leading zeros. Require a unique row per key. Prices are integer minor units. The example uses USD.
2. Match store, channel and selection exactly. The delivery must reference the baseline, have a distinct batch ID, and be newer by both revision and UTC timestamp. A delta must be the next revision.
3. A snapshot covers every active item in scope. A delta lists changed rows and any explicit removals. Both need a complete delivery. Pages are numbered from one. Each page records a zero-based starting row and a count, excluding the header. Require every page once, one batch ID, and contiguous spans covering all rows.
4. Each tombstone names one baseline SKU and the batch making the request. A missing marker list, stale marker, duplicate or conflict with a delivered row blocks the entire comparison. An empty list explicitly declares no removals.
5. Check for a surviving row, then an explicit marker. Interpret a silent omission only after all preceding checks succeed.

A tombstone is a request for review. This demonstration neither contacts a store nor changes a listing. The manifests are fictional statements supplied to the checker. A file digest identifies bytes, while completeness and scope remain assertions by the exporter.

## Inspect one recorded lookup

After installing the dependencies shown in the [main guide](../README.md), run these commands from the project root.

```sh
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify proof/receipts/delta.json --pack proof/skills.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite proof/receipts/delta.json --pack proof/skills.v5
```

The query text contains the rule heading. No catalog rows are sent to the search tool. The workflow uses the default read-only box principal and redacts the caller.
