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

- The instrumental 48 kHz stereo AAC score is gitignored at `guides/video/score.m4a` so tracked `guides/` stays lean. On a clean checkout, either place an instrumental audio file (at least **108 seconds** long) at `guides/video/score.m4a` or set `SCORE_PATH=/path/to/your-score.m4a` before running `guides/video/render.mjs`.
- Before rendering frames, `render.mjs` probes `SCORE_PATH` with `ffprobe` and rejects scores shorter than 108 seconds. Scores longer than 108 seconds are automatically trimmed to 108 seconds (`-t 108 -shortest`, encoded to 48 kHz stereo AAC when needed) so the master satisfies `chapters.mjs`'s exact-duration check.
- The on-screen waveform in `render.mjs` is driven by real per-frame RMS amplitude envelopes extracted directly from the first 108 seconds of the PCM audio stream via `ffmpeg`. No narration or synthesized TTS is used.
- Heavy rendered binaries (`guides/video/out/*.mp4`, `guides/video/*.m4a`, `guides/*.pdf`, `guides/node_modules/`) are gitignored so tracked `guides/` remains lean (< 5 MB). Local OFL fonts (`Sans.ttf`, `Mono.ttf`) and their licenses are stored in `guides/assets/`.

## Rebuild locally

Run from the repository root with Node 22+, FFmpeg/FFprobe, Poppler (`pdfinfo`, `pdftoppm`), Ardia (`CHROME_BIN="$HOME/.local/bin/ardia-automation"`), and an instrumental score (>= 108 s) supplied via `SCORE_PATH` or `guides/video/score.m4a`:

```sh
(
set -euo pipefail
export CHROME_BIN="$HOME/.local/bin/ardia-automation"
export SCORE_PATH="${SCORE_PATH:-guides/video/score.m4a}"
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
