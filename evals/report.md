# Nostr Agent Interface · Hermetic Evaluation Report

[Visual guide](../guides/index.html) · [48-tool offline index](../guides/start.html) · [Scorecard](scorecard.json) · [Eval cases](env/cases.mjs) · [Grader & calibration](env/grader.mjs)

## Observed Run Summary

- **Pinned commit:** `daee63c42172f0dfbf4bcb600ba6d9d67c8057bb`
- **Evaluated at:** `2026-12-27T00:36:48.122Z`
- **Status:** `pass` (**6/6** hard gates passed, **0** failed)
- **Grader calibration:** **32/32** adversarial checks (0 false passes, 0 false misses across `known_good`, `empty_degenerate`, and `plausible_wrong` classes)
- **Catalog & runtime coverage:** **48** tools validated structurally; **12** distinct NAI tools directly invoked and verified against live local relay / cryptographic oracle / MCP stdio

| Gate | Result | Latency | Verification method |
| --- | --- | --- | --- |
| `catalog_and_schemas` | PASS | 102 ms | CLI `list-tools --json` (48 unique tools, valid object schemas, required properties, core tool presence) |
| `keys_and_nip19_oracle` | PASS | 620 ms | Independent secp256k1 derivation + bech32/TLV decoding for `npub`, `nsec`, `note`, `nprofile`, and `hex` |
| `relay_publish_and_query` | PASS | 967 ms | Local ephemeral NIP-01 relay (`127.0.0.1:0`) received 3 signed events (kind 0 + kind 1 + 3-step pipeline event), verified by SHA-256 ID & BIP-340 Schnorr oracle, queried back via `getProfile` & `queryEvents` |
| `nip44_roundtrip` | PASS | 445 ms | NIP-44 v2 base64 framing check, zero plaintext leak, exact Bob decryption, verified wrong-key MAC rejection |
| `error_handling_and_silent_failures` | PASS | 621 ms | Malformed NIP-19/NIP-44 rejection (explicit error envelope or verified non-zero exit), non-zero exit on unknown tool / missing flag, `detectSilentFailure` catches `isError: false` diagnostic failures |
| `mcp_stdio_and_cli_parity` | PASS | 218 ms | Live `build/app/index.js mcp` JSON-RPC 2.0 `initialize`, `tools/list` (48/48 parity), and `tools/call` output parity with CLI |

## Architecture

This evaluation suite tests the built Nostr Agent Interface (`build/app/index.js`) end-to-end inside a hermetic local environment without relying on external relays or trusting NAI status text:

- **Ephemeral local NIP-01 relay** ([local-relay.mjs](env/local-relay.mjs)): binds `127.0.0.1:0` per run, implements `EVENT`, `REQ`/`EOSE`, `CLOSE`, and NIP-01 filter matching (`ids`, `authors`, `kinds`, `since`, `until`, `#tag`, `limit`), records raw wire events for independent inspection, and tears down cleanly.
- **Independent cryptographic oracle** ([oracle.mjs](env/oracle.mjs)): independently verifies secp256k1 key derivation, bech32/TLV NIP-19 checksums & HRPs, serialized NIP-01 SHA-256 event IDs, BIP-340 Schnorr signatures, and NIP-44 v2 payload framing via `@noble/curves`, `@noble/hashes`, and `@scure/base`.
- **Adversarial 3-class grader calibration** ([grader.mjs](env/grader.mjs)): executes every gate's actual grading function against 32 synthetic fixtures spanning `known_good`, `empty_degenerate`, and realistic `plausible_wrong` failure modes. Wired into CI via `node evals/verify.mjs validate`.

## Reproduce locally

```sh
npm ci
npm run build
node evals/verify.mjs validate
node evals/verify.mjs run
```

Raw per-case traces and checkpoints stay in gitignored `evals/results/<run-id>/`. Use `resume`, `compare`, and `record` on a clean checkout:

```sh
node evals/verify.mjs resume "<run-id>"
node evals/verify.mjs compare "<run-a>" "<run-b>"
node evals/verify.mjs record "<run-id>"
```
