# Nostr Agent Interface · End-to-end Nostr workflows for agents.

Discover 48 tools, generate keys safely, publish signed events to a local NIP-01 relay, encrypt with NIP-44, and run across CLI flags, JSON stdin, and MCP stdio.

[Visual guide](index.html) · [48-tool index](start.html) · [Print layout](print.html) · [Production notes](video/production.md) · [Eval report](../evals/report.md)

Run npm ci and npm run build from the repository root. Before the publish and query exercises, start the local NIP-01 relay in a second terminal with node evals/env/local-relay.mjs --port 7777 (press Ctrl+C to stop it when done). From Chapter 02's createKeypair output, export NOSTR_PRIVKEY, NOSTR_PUBKEY, and NOSTR_NPUB (and generate ephemeral ALICE_KEY/ALICE_NPUB, BOB_KEY/BOB_NPUB, and CAROL_KEY via createKeypair for Chapter 05) instead of pasting nsec into transcripts or logs.

01. [Discover the 48-tool catalog](discover.html)
02. [Generate keys & convert NIP-19 safely](keys.html)
03. [Publish a signed profile & note](publish.html)
04. [Query events & profiles back](query.html)
05. [Encrypt with NIP-44 & catch silent failures](encrypt.html)
06. [Call tools via flags, stdin & MCP](transports.html)

## 01 · Discover the 48-tool catalog

Inspect all 48 tools and their JSON Schemas locally before sending a single event or relay query.

### 1. Map the 48-tool surface

Nostr Agent Interface registers 48 tools across keys, profiles, notes, relays, NIP-44 encryption, and Blossom blobs. CLI, HTTP API, and MCP stdio all read the exact same tool registry.

![Six Nostr domains share one unified schema contract.](assets/diag-discover.png)

### 2. List every tool as JSON

Execute list-tools from the repository root. Confirm all 48 tools load cleanly with unique names, descriptions, and inputSchema definitions before wiring an automation.

```sh
node build/app/index.js cli list-tools --json
```

Captured output · CLI discovery · 48 tools

```text
48 tools returned in deterministic order
toolCount: 48
keys & NIP-19: createKeypair, convertNip19, analyzeNip19
relay & notes: createProfile, postNote, queryEvents, getProfile
crypto & DMs:  encryptNip44, decryptNip44, sendDmNip44
```

### 3. Inspect required options

Every tool supports --help. Check required fields, array JSON syntax, and optional relay lists. Use --authors and --kinds to keep relay queries narrow.

```sh
node build/app/index.js cli queryEvents --help
```

Captured output · Schema inspection · CLI help

```text
Inspect camelCase and kebab-case flags before calling
--relays <json>
--kinds <json>
--authors <json>
--ids <json>
```

**Where do you look up whether a tool expects camelCase JSON fields or kebab-case CLI flags?** list-tools and <tool> --help. list-tools returns the full JSON Schema for all 48 tools, and <tool> --help prints both --kebab-case and --camelCase options.

## 02 · Generate keys & convert NIP-19 safely

Create an ephemeral secp256k1 keypair, encode an nprofile with relay hints, and keep private keys out of terminal logs.

### 1. Keep nsec inside the boundary

A Nostr private key is a 32-byte secp256k1 scalar. Derive the x-only public key locally, store nsec in an environment variable or vault, and pass only public identifiers across boundaries.

![Derive secp256k1 keys locally and redact secrets.](assets/diag-keys.png)

### 2. Create an ephemeral keypair

Call createKeypair with --format both --json. Capture the public hex and npub for agent identity, and scrub Private Key (hex) and Private Key (nsec) from any saved output.

```sh
node build/app/index.js cli createKeypair --format both --json
```

Captured output · createKeypair · nsec redacted

```text
secp256k1 keypair verified by independent oracle
Public Key (hex):  a46df295062dd41bee...640c9aad1145
Public Key (npub): npub153kl99gx9h2phm4...4dz9zsz9gjam
Private Key (hex): [REDACTED — never log or commit]
Private Key (nsec): [REDACTED — store in vault/env]
```

### 3. Encode an nprofile pointer

Pass the public hex with targetType nprofile and a relays array. Independent bech32 TLV decoding confirms type 0 holds the 32-byte pubkey and type 1 carries the relay URL.

```sh
node build/app/index.js cli convertNip19 --input a46df295062dd41beeb2c22642c200fe3c5808b023a8245dd66e640c9aad1145 --target-type nprofile --relays '["ws://127.0.0.1:7777"]' --json
```

Captured output · convertNip19 · TLV nprofile

```text
Encode pubkey + relay routing hint into one pointer
Conversion successful!
Target: nprofile (TLV type 0 = pubkey, type 1 = relay)
Result: nprofile1qqs2gm0jj5rzm4q...8gmnwdeh0t82pl
Oracle check: HRP=nprofile, relay=ws://127.0.0.1:7777
```

**Which identifier is safe to share publicly with relays and peers?** npub or nprofile. Share npub or nprofile only. Never log, commit, or paste nsec or raw private hex keys into transcripts or prompts.

## 03 · Publish a signed profile & note

Publish a real kind-0 profile and kind-1 note to a local NIP-01 relay and verify the BIP-340 Schnorr signatures.

### 1. Trace the NIP-01 signing flow

Start the local relay in another terminal with node evals/env/local-relay.mjs --port 7777 (Ctrl+C to stop). Each event computes id = sha256([0, pubkey, created_at, kind, tags, content]) and signs id with BIP-340 Schnorr before sending.

![Serialize, SHA-256 hash, Schnorr sign, and send.](assets/diag-publish.png)

### 2. Publish kind-0 metadata

Invoke createProfile targeting your local relay URL. The relay stores the kind-0 JSON metadata event and returns ["OK", id, true, ""].

```sh
node build/app/index.js cli createProfile --private-key "$NOSTR_PRIVKEY" --name "NAI Field Guide Bot" --about "End-to-end Nostr agent verified on a local NIP-01 relay" --relays '["ws://127.0.0.1:7777"]' --json
```

Captured output · createProfile · kind 0

```text
Profile published to 1/1 local relays
Kind: 0 (NIP-01 profile metadata)
Event ID: 06563501d0957b393375...3aee62c86a51
Name: NAI Field Guide Bot
Oracle: SHA-256 ID valid · BIP-340 Schnorr signature valid
```

### 3. Post a signed kind-1 note

Call postNote with content, tags, and relays. Independent cryptographic verification confirms both the kind-0 profile and kind-1 note carry valid Schnorr signatures.

```sh
node build/app/index.js cli postNote --private-key "$NOSTR_PRIVKEY" --content "Signed kind-1 note published and verified via local NIP-01 relay." --tags '[["t","nai-guide"]]' --relays '["ws://127.0.0.1:7777"]' --json
```

Captured output · postNote · kind 1

```text
Note published to 1/1 local relays
Note ID: 22002ec2c6bdf6d0fcae...31ef55f1f210
Author:  npub153kl99gx9h2phm4...z9zsz9gjam
Content: "Signed kind-1 note published and verified via local NIP-01 relay."
Relay ACK: ["OK", event_id, true, ""] · Schnorr valid
```

**What proves a relay actually received a valid signed event?** OK ACK plus SHA-256 ID and Schnorr signature verification. Verify the event received by the relay against its serialized SHA-256 ID and BIP-340 Schnorr signature rather than trusting status text alone.

## 04 · Query events & profiles back

Read the published profile and kind-1 notes back from the local relay using structured NIP-01 REQ filters.

### 1. Follow the REQ and EOSE cycle

Keep node evals/env/local-relay.mjs --port 7777 running from Chapter 03 (stop it with Ctrl+C after querying). A narrow REQ filter collects matching events until EOSE and closes cleanly.

![Relays stream matching EVENT frames, then EOSE.](assets/diag-query.png)

### 2. Fetch the profile by npub

Call getProfile with the agent's npub and local relay URL. Confirm Name and About match the published kind-0 payload byte for byte.

```sh
node build/app/index.js cli getProfile --pubkey "$NOSTR_NPUB" --relays '["ws://127.0.0.1:7777"]' --json
```

Captured output · getProfile · local relay read

```text
Profile metadata fetched back from local relay
Name: NAI Field Guide Bot
Display Name: NAI Field Guide Bot
About: End-to-end Nostr agent verified on a local NIP-01 relay
Source relay: ws://127.0.0.1:7777
```

### 3. Filter kind-1 notes

Pass authors, kinds, and relays to queryEvents. Match the returned event IDs and content against the events stored by the local relay.

```sh
node build/app/index.js cli queryEvents --authors "[\"$NOSTR_PUBKEY\"]" --kinds '[1]' --relays '["ws://127.0.0.1:7777"]' --json
```

Captured output · queryEvents · kind 1 filter

```text
Found 1 signed kind-1 event for this author
ID: 22002ec2c6bdf6d0fcae9b...31ef55f1f210
Content: Signed kind-1 note published and verified via local NIP-01 relay.
Kind: 1 · Author: a46df295062dd41b...0c9aad1145
getKind1Notes verified: 1 note · EOSE received
```

**Which filter fields narrow a queryEvents call to one agent's text notes?** authors and kinds: [1]. Combining authors with kinds: [1] instructs the relay to return only kind-1 text notes from that specific public key before EOSE.

## 05 · Encrypt with NIP-44 & catch silent failures

Encrypt and decrypt payloads between two keypairs using NIP-44 v2, and guard against tool failures that return isError: false.

### 1. Verify encryption & failure guards

NIP-44 v2 encrypts with ChaCha20 and authenticates with HMAC-SHA256 using an ECDH shared secret. Downstream agents must also check tool text for failure diagnostics.

![Combine NIP-44 MAC checks with response validation.](assets/diag-encrypt.png)

### 2. Run a NIP-44 roundtrip

Export Alice, Bob, and Carol keys from createKeypair. Encrypt to BOB_NPUB, decrypt with BOB_KEY to confirm exact plaintext recovery, and verify CAROL_KEY fails MAC.

```sh
CT=$(node build/app/index.js cli encryptNip44 --private-key "$ALICE_KEY" --recipient-pubkey "$BOB_NPUB" --plaintext "Agent handoff token: relay-sync-verified") && printf '%s' "$CT" | grep -Eq '^[A-Za-z0-9+/=]{132,}$' && [ "$(node build/app/index.js cli decryptNip44 --private-key "$BOB_KEY" --sender-pubkey "$ALICE_NPUB" --ciphertext "$CT")" = "Agent handoff token: relay-sync-verified" ] && node build/app/index.js cli decryptNip44 --private-key "$CAROL_KEY" --sender-pubkey "$ALICE_NPUB" --ciphertext "$CT" | grep -qi "failed"
```

Captured output · encryptNip44 -> decryptNip44

```text
NIP-44 v2 ciphertext decrypts to exact plaintext
Ciphertext (v2, 131B): AoNDL32gpc48j2nRIzktpdsS...pCFaaTEA1oI=
Decrypted by Bob: Agent handoff token: relay-sync-verified
Plaintext in ciphertext: false · Wrong-key MAC: rejected
```

### 3. Catch a silent isError=false failure

Malformed input returns isError: false alongside Conversion failed in content[0].text. Require an explicit Result: line and valid format before chaining the next tool.

```sh
node build/app/index.js cli convertNip19 --input not-a-nostr-id --target-type hex --json
```

Captured output · Silent failure guard · isError=false

```text
isError is false even though conversion failed
isError: false
content[0].text: Conversion failed: Input is not a valid NIP-19 entity or hex string
Guard rule: reject if text lacks Result: or reports failure
```

**Can an agent rely on isError: false alone to confirm a tool succeeded?** No — inspect content[0].text and verify the payload. Several tools report diagnostics like Conversion failed inside content[0].text while keeping isError: false. Always validate the structured output.

## 06 · Call tools via flags, stdin & MCP

Invoke the exact same 48 tools through kebab-case CLI flags, piped JSON stdin, or the live MCP stdio JSON-RPC server.

### 1. Compare all three transports

Use --kebab-case flags in interactive shells, --stdin for piped scripts, and node build/app/index.js mcp for JSON-RPC 2.0 MCP clients.

![CLI flags, JSON stdin, and MCP share one runtime.](assets/diag-transports.png)

### 2. Match flags and piped stdin

Compare --input / --target-type flags against a piped camelCase JSON object on --stdin. Both decode to the exact same 64-character hex public key.

```sh
printf '{"input":"%s","targetType":"hex"}' "npub153kl99gx9h2phm4jcgny9ssqlc79sz9syw5zghwkdejqex4dz9zsz9gjam" | node build/app/index.js cli convertNip19 --stdin --json
```

Captured output · CLI flags & --stdin parity

```text
Named flags and piped JSON decode to the exact same bytes
Flags (--input / --target-type): a46df295062dd41bee...640c9aad1145
Stdin ({"input","targetType"}):  a46df295062dd41bee...640c9aad1145
Exact 64-hex match: true
```

### 3. Verify live MCP stdio parity

Boot node build/app/index.js mcp, run JSON-RPC 2.0 initialize and tools/list (48 tools), and call convertNip19 to verify byte-for-byte output parity with the CLI.

```sh
node build/app/index.js mcp  # JSON-RPC 2.0 over stdio
```

Captured output · MCP stdio · JSON-RPC 2.0

```text
MCP initialize, tools/list, and tools/call match CLI
serverInfo: nostr (2024-11-05)
tools/list count: 48 (matches CLI 48/48)
tools/call convertNip19: a46df295062dd41bee...640c9aad1145
CLI == MCP output parity: true
```

**What stays identical across CLI flags, JSON stdin, and MCP stdio?** Tool names, schemas, and decoded outputs. All three transports bind to the same 48-tool runtime, returning identical outputs for identical tool arguments.

---

[48-tool interactive index](start.html) · [Video production & rebuild notes](video/production.md) · [Hermetic eval report](../evals/report.md)
