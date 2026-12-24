# Nostr Agent Interface · One tool, two ways to call it.

[Open the visual guide](index.html) · [Run the evals](../evals/REPORT.md)

Find a tool, convert a public identifier and check the response before using it in an automation. This example stays on your machine.

The offline index lists the [tool catalog](../artifacts/tools.json) and its required inputs. The public example is the synthetic 32-byte value ending in `01` from [the cases](../evals/env/cases.mjs).

## Explore a public example

Recorded CLI output for 63 zeroes followed by 1. No key entry, relay connection or signing.

- **Public key** — npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqshp52w2 · Target  /  npub
- **Event ID** — note1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsxthhhz · Target  /  note
- **Back to hex** — 0000000000000000000000000000000000000000000000000000000000000001 · Flags and JSON return the same bytes.
- **Invalid input** — Conversion failed · Input is not a valid NIP-19 entity or hex string

Use Node 24 or newer and the locked npm dependencies. The build regenerates the tool catalog. An unexpected tracked change stops the run for review.

```sh
npm ci
npm run build
```

## 1. Start with the input contract

From the repository root, install dependencies and build once. Find convertNip19 in the tool index. Its schema requires input and targetType. Use --target-type in CLI flags and targetType in JSON.

Use the checked-in catalog to see optional fields and allowed target values. Only use the synthetic public example here.

```sh
npm ci
npm run build
node build/app/index.js cli list-tools --json
```

## 2. Choose the identifier type

Use npub for a public key and note for an event ID. The same sample bytes produce two different identifiers. Switch between the results above and compare their prefixes.

To reverse the example, pass the npub and choose hex. The two commands below should return the same 64 characters.

```sh
node build/app/index.js cli convertNip19 --input 0000000000000000000000000000000000000000000000000000000000000001 --target-type npub --json

node build/app/index.js cli convertNip19 --input npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqshp52w2 --target-type hex --json

node build/app/index.js cli call convertNip19 '{"input":"npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqshp52w2","targetType":"hex"}' --json
```

## 3. Read the result inside the envelope

Try the invalid example. The CLI returned a content item containing Conversion failed. The outer response alone can look successful.

Before passing the output to the next step, inspect content[0].text for the expected Result line and verify the value. Stop the workflow on a diagnostic.

```sh
node build/app/index.js cli convertNip19 --input not-a-nostr-id --target-type hex --json
```

## Check the guide

Open `guides/index.html` from disk. Run these checks with Node 24+ and the Ardia automation launcher on macOS. The pinned browser driver goes into the ignored results directory.

```sh
npm install --prefix evals/results/qa --ignore-scripts --no-save playwright-core@1.66.0
CHROME_BIN="$HOME/.local/bin/ardia-automation" node guides/qa.mjs
```

Review both screenshots in `evals/results/qa`. Repeat after changing the copy, examples or captures. Keep the visual and text editions in sync with the cases.
