# Nostr Agent Interface · Hermetic Evaluation Report

[Visual guide](../guides/index.html) · [48-tool offline index](../guides/start.html) · [Scorecard](scorecard.json) · [Eval cases](env/cases.mjs) · [Grader & calibration](env/grader.mjs)

## Architecture

This evaluation suite tests the built Nostr Agent Interface (`build/app/index.js`) end-to-end inside a hermetic local environment without relying on external relays or trusting NAI status text:

- **Ephemeral local NIP-01 relay** ([local-relay.mjs](env/local-relay.mjs)): binds `127.0.0.1:0` per run, implements `EVENT`, `REQ`/`EOSE`, `CLOSE`, and NIP-01 filter matching (`ids`, `authors`, `kinds`, `since`, `until`, `#tag`, `limit`), records raw wire events for independent inspection, and tears down cleanly.
- **Independent cryptographic oracle** ([oracle.mjs](env/oracle.mjs)): independently verifies secp256k1 key derivation, bech32/TLV NIP-19 checksums & HRPs, serialized NIP-01 SHA-256 event IDs, BIP-340 Schnorr signatures, and NIP-44 v2 payload framing via `@noble/curves`, `@noble/hashes`, and `@scure/base`.
- **Adversarial 3-class grader calibration** ([grader.mjs](env/grader.mjs)): executes every gate's actual grading function against 26 synthetic fixtures spanning `known_good`, `empty_degenerate`, and multiple `plausible_wrong` failure modes (corrupted Schnorr signature, tampered event ID, empty relay, plaintext leaked in NIP-44 ciphertext, silent `isError: false` failure accepted as success, MCP/CLI count or output drift). Wired into CI via `node evals/verify.mjs validate`.

## Hard gates

1. **`catalog_and_schemas`** — Discovers all 48 tools via `cli list-tools --json`, asserting unique names, non-empty descriptions, valid JSON object schemas, required fields defined in `properties`, and presence of core Nostr tools.
2. **`keys_and_nip19_oracle`** — Generates a fresh keypair via `createKeypair`, converts across `npub`, `note`, `nprofile` (with relay hint), and `hex` via both CLI flags and JSON dispatch, verifying every derived key and bech32/TLV payload in `oracle.mjs`.
3. **`relay_publish_and_query`** — Publishes a real signed kind-0 profile (`createProfile`), kind-1 note (`postNote`), and explicit 3-step pipeline event (`createNostrEvent` -> `signNostrEvent` -> `publishNostrEvent`) to the ephemeral local relay, verifies every raw wire event's SHA-256 ID and BIP-340 Schnorr signature independently, and queries them back with `getProfile` and `queryEvents`.
4. **`nip44_roundtrip`** — Exercises real NIP-44 v2 encryption (`encryptNip44`) and decryption (`decryptNip44`) across ephemeral Alice/Bob/Carol keypairs, asserting v2 base64 framing, zero plaintext leakage, exact decryption for Bob, and MAC rejection for Carol.
5. **`error_handling_and_silent_failures`** — Sends malformed NIP-19 and NIP-44 inputs plus unknown tools / missing required options; asserts safe rejection without bogus hex output and verifies `detectSilentFailure` catches `isError: false` diagnostic failure payloads.
6. **`mcp_stdio_and_cli_parity`** — Boots the real MCP stdio server (`node build/app/index.js mcp`), runs JSON-RPC 2.0 `initialize`, `tools/list`, and `tools/call`, and asserts 48-tool catalog and `convertNip19` output parity with the CLI plus oracle verification of MCP `createKeypair`.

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
