# The absent SKU

Both CSV files list four products and total **$32.90**. One lists ink `007` and ribbon `7`. The other still lists the ribbon, but the ink is gone. Should a catalog agent carry the ink forward?

Try the **[offline walkthrough](index.html)** by opening the downloaded file in a browser. Switch between the first four scenarios. Only the delivery record changes. No listing is edited.

| Export evidence for `007` | Recommendation | Recorded lookup |
| --- | --- | --- |
| Complete replacement for the same store and channel | Review the unexplained absence | [Snapshot omission](proof/receipts/snapshot.json) |
| Complete changes-only feed | Keep the existing listing | [Unchanged patch](proof/receipts/delta.json) |
| Same patch with a current removal marker | Review the explicit removal | [Explicit delisting](proof/receipts/explicit.json) |
| The final page never arrived | Pause and request the missing data | [Page coverage](proof/receipts/pages.json) |

![The offline walkthrough shows the two catalogs beside the recommendation for a full snapshot.](preview.png)

## Run locally

Use Node.js 22.12 or newer. The browser view replays saved examples. The following commands recompute the catalog decisions with Node alone.

```sh
node demo.mjs
node demo.mjs patch
node --test tests/review.test.mjs
```

For the Knolo checks, install the locked packages once. Both scripts then run locally over files and standard streams. The box indexes just the nine [rule cards](rules/) in an isolated workspace under `.replay/`.

```sh
npm ci --ignore-scripts --no-fund --no-audit
node verify.mjs
node live.mjs
```

- `verify.mjs` replays all nine saved bundles through the official CLI. It checks the exact text returned by each lookup and rejects all 72 pairings with a different rule.
- `live.mjs` builds and exports a fresh V5 image, mounts the copy with the stdio MCP server, and calls `knolo_status`, `knolo_verify`, `knolo_search` and `knolo_get`. It exports redacted receipts and runs `receipt verify` and `receipt cite` on each one. The image and object IDs must match. Fresh receipt IDs and timestamps vary.

## Evidence and limits

The [16 decisions](proof/decisions.json) link each case to its deciding rule. [CLI results](proof/checks.json) contain the recorded verify and cite objects. The receipts establish which rule was retrieved. The [catalog checker](src/check.mjs) separately applies the [synthetic export contract](data/README.md). A genuine supplier would still need to establish whether its export declaration was truthful.

```text
sha256     2b6b0801ff4a5cc02efc36ef7815f013a90ce0d3cc5905eb3493be491e41ec54
stateRoot  sha256-92436fc1a43a91eecc8ee687d3569ef723ba2cf85b4ed2e999bab0fd893df874
```

Reproduced with Node 26.13.1, npm 11.20.0, Knolo Box 0.1.2, MCP 0.2.4, core 6.2.4 and CLI 6.2.11. The workflow follows the upstream [share and mount](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/pack-share-mount.md) and [portable receipt](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/receipt-bundle.md) guides.

## Origin

Created for huangyuanv with OpenAI Codex. The agent generated the fictional records, rule cards, implementation, tests, viewer and documentation, then ran the verification tools locally. The original materials are offered under [Apache-2.0](LICENSE). Third-party tools retain their own licenses.
