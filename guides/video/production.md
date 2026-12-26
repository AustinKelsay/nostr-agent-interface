# Nostr Agent Interface · Video & Guide Production Notes

## Brief and delivery

End-to-end visual guide and 1080p walkthrough film covering the real Nostr Agent Interface workflow:
1. Discover all 48 tools and JSON Schemas
2. Generate ephemeral secp256k1 keys and convert NIP-19 pointers safely (never leaking `nsec`)
3. Publish signed kind-0 profiles and kind-1 notes to a local ephemeral NIP-01 relay
4. Query profiles and events back with narrow REQ filters
5. Encrypt/decrypt with NIP-44 v2 and guard against silent `isError: false` failures
6. Call identical tools via CLI flags, piped JSON `--stdin`, and live MCP stdio JSON-RPC

The master film renders at **1920 × 1080, 24 fps, 2,592 frames (108 seconds)** with 6 embedded chapter markers (18 seconds each, three 144-frame shots per chapter). Each chapter pairs an explicitly labeled protocol/architecture diagram with two live captured CLI/relay/MCP terminal outputs.

## Audio and binary hygiene

- The instrumental 48 kHz stereo AAC score lives locally at gitignored `guides/video/score.m4a` (or via `SCORE_PATH`).
- The on-screen waveform in `render.mjs` is driven by real per-frame RMS amplitude envelopes extracted directly from the PCM audio stream via `ffmpeg`. No narration or synthesized TTS is used.
- Heavy rendered binaries (`guides/video/out/*.mp4`, `guides/video/*.m4a`, `guides/*.pdf`, `guides/node_modules/`) are gitignored so tracked `guides/` remains lean (< 5 MB). Local OFL fonts (`Sans.ttf`, `Mono.ttf`) and their licenses are stored in `guides/assets/`.

## Rebuild locally

Run from the repository root with Node 22+, FFmpeg/FFprobe, Poppler (`pdfinfo`, `pdftoppm`), and Ardia (`CHROME_BIN="$HOME/.local/bin/ardia-automation"`):

```sh
(
set -euo pipefail
export CHROME_BIN="$HOME/.local/bin/ardia-automation"
npm ci
npm run build
npm --prefix guides ci
node guides/fixtures/reset.mjs
node guides/src/diagrams.mjs
node guides/src/site.mjs
node guides/video/render.mjs proof
node guides/video/render.mjs master
node guides/video/chapters.mjs
node guides/qa.mjs --print
)
```
