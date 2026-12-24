# Nostr Agent Interface · Local evaluation

[Visual guide](../guides/index.html) · [Scorecard](scorecard.json) · [Cases and expected outcomes](env/cases.mjs)

- **Catalog** compares the 48 names, descriptions and schemas returned by CLI discovery with the checked-in manifest.
- **Encode and dispatch** compare public key and event encodings with fixed NIP-19 examples and check both flag and JSON decoding against the exact original hex value.
- **Invalid input** checks the diagnostic text inside the response. This suite covers the built CLI locally. It does not establish network availability or HTTP and MCP parity.

## Reproduce a run

Start in a clean checkout at the commit in the scorecard. Use Node 24 or newer and the locked npm dependencies. The eval runner runs the build and checks for a clean tree again afterward. If the build rewrites `artifacts/tools.json`, the runner stops before measurement. Review the change with `git diff HEAD -- artifacts/tools.json`.

```sh
npm ci
node evals/verify.mjs validate
node evals/verify.mjs run
```

The runner rebuilds the product and fingerprints the output and prints a run ID. It checks a correct observation, an empty result and a plausible wrong result for every case. Each measurement gets a temporary directory. Checkpoints and raw measurements stay under the ignored `evals/results/<id>/`.

## Compare or publish

Replace the example variables with the printed IDs. Resume retries only unfinished or failed cases on the same revision and setup. Compare two complete runs with the same case definitions, grader, runtime and platform. A failed candidate exits nonzero. Elapsed times include startup and fixture work. Compare on the same machine under similar load.

```sh
node evals/verify.mjs resume "$FIRST"
node evals/verify.mjs run
node evals/verify.mjs compare "$FIRST" "$SECOND"
node evals/verify.mjs record "$SECOND"
```

Record only from a clean tree at the measured revision. A failed run writes a failing scorecard and exits nonzero. Inspect the per-case observations before accepting any change. After [guide QA](../guides/README.md), pin `guides/manifest.json` and `evals/scorecard.json` to that same revision and commit the two receipts together.
