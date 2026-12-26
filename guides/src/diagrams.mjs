import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(new URL("../package.json", import.meta.url));
const { createCanvas, GlobalFonts } = require("@napi-rs/canvas");

if (!GlobalFonts.registerFromPath("guides/assets/Sans.ttf", "GuideSans")) {
  throw new Error("Failed to register guides/assets/Sans.ttf");
}
if (!GlobalFonts.registerFromPath("guides/assets/Mono.ttf", "GuideMono")) {
  throw new Error("Failed to register guides/assets/Mono.ttf");
}

const proof = JSON.parse(fs.readFileSync("guides/fixtures/proof.json", "utf8"));
const W = 1200;
const H = 760;

const C = {
  bg: "#121024",
  bg2: "#1d183b",
  panel: "#191632",
  panelAlt: "#141826",
  border: "#ffffff28",
  accent: "#d9bbff",
  cyan: "#89e6fa",
  green: "#7ef2b8",
  amber: "#ffd27d",
  rose: "#ff8da1",
  ink: "#f6f7fb",
  muted: "#b9bed4",
};

function makeCanvas(tag, title) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, C.bg2);
  grad.addColorStop(1, C.bg);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural grid
  ctx.strokeStyle = "#ffffff08";
  ctx.lineWidth = 1;
  for (let x = 40; x < W; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 40; y < H; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // Header badge & title
  const badgeText = `DIAGRAM · ${tag.toUpperCase()}`;
  ctx.font = "15px GuideMono";
  const badgeW = Math.ceil(ctx.measureText(badgeText).width) + 40;
  roundBox(ctx, 48, 38, badgeW, 34, 17, "#d9bbff1e", "#d9bbff70");
  text(ctx, badgeText, 68, 61, 15, C.accent, "GuideMono");
  text(ctx, title, 48, 122, 34, C.ink, "GuideSans", 1100);
  hLine(ctx, 48, 148, W - 48, "#ffffff22", 1.5);

  return { canvas, ctx };
}

function roundBox(ctx, x, y, w, h, r, fill, strokeColor = null, lineW = 1.5) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (strokeColor) {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineW;
    ctx.stroke();
  }
}

function text(ctx, str, x, y, size, color, font = "GuideSans", maxW = 1100) {
  ctx.font = `${size}px ${font}`;
  let s = size;
  const w = ctx.measureText(str).width;
  if (w > maxW) {
    s = (size * maxW) / w;
    ctx.font = `${s}px ${font}`;
  }
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function hLine(ctx, x1, y, x2, color, w = 2) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
}

function arrow(ctx, x1, y1, x2, y2, color = C.cyan, w = 3) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = 12;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

function save(canvas, name) {
  const outPath = path.join("guides/assets", name);
  fs.writeFileSync(outPath, canvas.toBuffer("image/png"));
  console.log("Wrote", outPath);
}

// 1. Discover: 48-tool domain matrix + unified schema runtime
{
  const { canvas, ctx } = makeCanvas("48-tool surface", "One JSON Schema registry powers 48 Nostr tools");
  const domains = [
    ["Keys & NIP-19", "3 tools", "createKeypair, convertNip19, analyzeNip19", C.accent],
    ["Profiles & Social", "10 tools", "createProfile, getProfile, follow, reactToEvent", C.cyan],
    ["Notes & Events", "12 tools", "postNote, queryEvents, createNostrEvent, sign", C.green],
    ["NIP-44 & NIP-04 DMs", "8 tools", "encryptNip44, decryptNip44, sendDmNip44", C.amber],
    ["Relays & Zaps", "8 tools", "setRelayList, getRelayList, getAllZaps", C.rose],
    ["Blossom Blobs", "7 tools", "uploadBlob, downloadBlob, mirrorBlob, listBlobs", "#b3a8ff"],
  ];

  domains.forEach(([title, count, items, col], i) => {
    const colIdx = i % 3;
    const rowIdx = Math.floor(i / 3);
    const x = 48 + colIdx * 374;
    const y = 184 + rowIdx * 184;
    roundBox(ctx, x, y, 354, 158, 16, C.panel, col + "75", 2);
    roundBox(ctx, x + 20, y + 18, 92, 26, 13, col + "25", col + "90", 1);
    text(ctx, count, x + 32, y + 36, 14, col, "GuideMono");
    text(ctx, title, x + 20, y + 78, 23, C.ink, "GuideSans", 314);
    text(ctx, items, x + 20, y + 114, 14, C.muted, "GuideMono", 314);
    text(ctx, "Schema: strict Zod -> JSON Schema", x + 20, y + 140, 13, col, "GuideMono", 314);
  });

  // Bottom bar: unified runtime
  roundBox(ctx, 48, 574, 1104, 132, 18, "#0e1222", C.accent + "88", 2);
  text(ctx, "UNIFIED TOOL RUNTIME  (artifacts/tools.json · 48 canonical schemas)", 76, 614, 16, C.accent, "GuideMono");
  const pills = [
    ["CLI Flags (--kebab-case)", 76, C.cyan],
    ["CLI JSON (--stdin / call)", 438, C.green],
    ["MCP Stdio (JSON-RPC 2.0)", 800, C.amber],
  ];
  for (const [label, px, col] of pills) {
    roundBox(ctx, px, 636, 326, 48, 12, col + "1c", col + "90", 1.5);
    text(ctx, label, px + 20, 666, 16, col, "GuideMono", 290);
  }
  save(canvas, "diag-discover.png");
}

// 2. Keys: secp256k1 derivation + nsec safety boundary
{
  const { canvas, ctx } = makeCanvas("key boundary", "Keep nsec private; share only npub or nprofile");

  // Private vault zone
  roundBox(ctx, 48, 188, 398, 500, 20, "#2a1426", C.rose + "aa", 2.5);
  text(ctx, "PRIVATE SECRET BOUNDARY", 74, 228, 15, C.rose, "GuideMono");
  text(ctx, "Never log, print, or commit", 74, 264, 23, C.ink, "GuideSans", 346);
  roundBox(ctx, 74, 296, 346, 116, 14, "#150b16", C.rose + "66");
  text(ctx, "32-byte secp256k1 scalar", 92, 328, 14, C.rose, "GuideMono");
  text(ctx, "privHex: [REDACTED]", 92, 360, 18, C.ink, "GuideMono");
  text(ctx, "nsec1:   [REDACTED]", 92, 392, 18, C.ink, "GuideMono");
  roundBox(ctx, 74, 438, 346, 214, 14, "#150b16", "#ffffff25");
  text(ctx, "SAFE STORAGE RULES", 92, 472, 14, C.amber, "GuideMono");
  text(ctx, "1. Pass via $NOSTR_PRIVKEY env", 92, 508, 16, C.muted, "GuideSans", 310);
  text(ctx, "2. Never commit to fixtures/git", 92, 544, 16, C.muted, "GuideSans", 310);
  text(ctx, "3. Use ephemeral keys in tests", 92, 580, 16, C.muted, "GuideSans", 310);
  text(ctx, "4. Scrub transcripts before save", 92, 616, 16, C.muted, "GuideSans", 310);

  // Public shareable zone
  roundBox(ctx, 624, 188, 528, 500, 20, "#10212b", C.green + "99", 2.5);
  text(ctx, "PUBLIC SHAREABLE IDENTIFIERS", 652, 228, 15, C.green, "GuideMono");
  text(ctx, "Verified by bech32 checksum & HRP", 652, 264, 23, C.ink, "GuideSans", 472);

  // Arrow in clean 178px center channel (446..624)
  arrow(ctx, 464, 354, 606, 354, C.cyan, 4);
  text(ctx, "derive pubkey", 476, 332, 14, C.cyan, "GuideMono", 142);
  text(ctx, "one-way BIP-340", 468, 384, 14, C.muted, "GuideMono", 146);

  const pubShort = proof.meta.pubHex.slice(0, 18) + "..." + proof.meta.pubHex.slice(-10);
  const npubShort = proof.meta.npub.slice(0, 20) + "..." + proof.meta.npub.slice(-10);
  const nprofShort = proof.meta.nprofile.slice(0, 22) + "..." + proof.meta.nprofile.slice(-10);

  const cards = [
    ["hex (64 lowercase hex chars)", pubShort, "Protocol-level pubkey inside NIP-01 JSON", C.cyan],
    ["npub (bech32 HRP = npub)", npubShort, "Human-safe public identity with checksum", C.green],
    ["nprofile (TLV: pubkey + relay)", nprofShort, `Routes peers to ${proof.meta.relayExample}`, C.accent],
  ];
  cards.forEach(([lbl, val, desc, col], idx) => {
    const cy = 296 + idx * 126;
    roundBox(ctx, 652, cy, 472, 108, 14, "#0b141c", col + "70", 1.5);
    text(ctx, lbl, 672, cy + 28, 14, col, "GuideMono");
    text(ctx, val, 672, cy + 60, 18, C.ink, "GuideMono", 434);
    text(ctx, desc, 672, cy + 90, 15, C.muted, "GuideSans", 434);
  });

  save(canvas, "diag-keys.png");
}

// 3. Publish: NIP-01 Event JSON -> Local Relay -> Independent Oracle
{
  const { canvas, ctx } = makeCanvas("nip-01 publish flow", "Sign kind-0 & kind-1 events and verify over the wire");

  // Left: Signed NIP-01 Event structure
  roundBox(ctx, 48, 184, 496, 520, 18, "#0f1422", C.accent + "85", 2);
  text(ctx, "SIGNED NIP-01 EVENT JSON", 74, 220, 15, C.accent, "GuideMono");
  const jsonLines = [
    "{",
    `  "id": "${proof.meta.kind1Id.slice(0, 20)}...",`,
    `  "pubkey": "${proof.meta.pubHex.slice(0, 16)}...",`,
    '  "created_at": 1798328400,',
    '  "kind": 1,',
    '  "tags": [["t", "nai-guide"]],',
    '  "content": "Signed kind-1 note...",',
    '  "sig": "64-byte BIP-340 Schnorr..."',
    "}",
  ];
  jsonLines.forEach((ln, i) => {
    const col = ln.includes('"id"') || ln.includes('"sig"') ? C.green : ln.includes('"kind"') ? C.cyan : C.ink;
    text(ctx, ln, 74, 266 + i * 38, 16, col, "GuideMono", 444);
  });
  roundBox(ctx, 74, 612, 444, 66, 12, "#7ef2b818", C.green + "80");
  text(ctx, "id = sha256([0, pubkey, created_at, kind, tags, content])", 88, 640, 12, C.green, "GuideMono", 416);
  text(ctx, "sig = schnorr.sign(id, privateKey)", 88, 664, 12, C.green, "GuideMono", 416);

  // Right top: Local Ephemeral Relay
  roundBox(ctx, 698, 184, 454, 236, 18, "#10212b", C.cyan + "90", 2);
  text(ctx, "LOCAL EPHEMERAL RELAY", 724, 220, 15, C.cyan, "GuideMono");
  text(ctx, proof.meta.relayExample, 724, 256, 23, C.ink, "GuideMono");
  text(ctx, "• Receives kind-0 profile metadata", 724, 298, 17, C.muted, "GuideSans", 404);
  text(ctx, "• Receives kind-1 signed text notes", 724, 334, 17, C.muted, "GuideSans", 404);
  text(ctx, "• Stores events in memory for REQ", 724, 370, 17, C.muted, "GuideSans", 404);
  text(ctx, "• Tears down with zero net traffic", 724, 402, 15, C.cyan, "GuideSans", 404);

  // Middle arrows in generous 154px gap (544..698)
  arrow(ctx, 560, 316, 682, 316, C.cyan, 3.5);
  text(ctx, '["EVENT", ev]', 564, 298, 13, C.cyan, "GuideMono", 120);
  arrow(ctx, 682, 378, 560, 378, C.green, 3.5);
  text(ctx, '["OK", true]', 568, 406, 13, C.green, "GuideMono", 120);

  // Arrow down to oracle
  arrow(ctx, 925, 428, 925, 480, C.amber, 3.5);

  // Right bottom: Independent Oracle
  roundBox(ctx, 698, 490, 454, 214, 18, "#221c12", C.amber + "95", 2);
  text(ctx, "INDEPENDENT CRYPTO ORACLE", 724, 526, 15, C.amber, "GuideMono");
  text(ctx, "Verifies raw wire events directly", 724, 560, 21, C.ink, "GuideSans", 404);
  text(ctx, "[OK] Recomputes SHA-256 event ID", 724, 600, 15, C.green, "GuideMono", 404);
  text(ctx, "[OK] Validates BIP-340 Schnorr sig", 724, 636, 15, C.green, "GuideMono", 404);
  text(ctx, "[OK] Rejects tampered IDs or sigs", 724, 672, 15, C.green, "GuideMono", 404);

  save(canvas, "diag-publish.png");
}

// 4. Query: REQ -> EVENT stream -> EOSE -> CLI readout
{
  const { canvas, ctx } = makeCanvas("relay req / eose", "Filter events narrowly by author, kind, and limit");

  const steps = [
    ["1. CLIENT REQ", '["REQ", "sub-1", {"authors": ["e966..."], "kinds": [1]}]', "Narrows query to one author + kind 1", C.cyan],
    ["2. RELAY MATCH", "Indexes stored events by author, kind, tags & time", "Sorts newest-first up to requested limit", C.accent],
    ["3. EVENT STREAM", `["EVENT", "sub-1", {id: "${proof.meta.kind1Id.slice(0, 14)}...", kind: 1}]`, "Delivers cryptographically signed events", C.green],
    ["4. EOSE & CLOSE", '["EOSE", "sub-1"]  ->  ["CLOSE", "sub-1"]', "Signals end of stored events; frees socket", C.amber],
  ];

  steps.forEach(([title, wire, note, col], idx) => {
    const y = 182 + idx * 130;
    roundBox(ctx, 48, y, 1104, 102, 16, C.panel, col + "85", 2);
    roundBox(ctx, 72, y + 20, 198, 36, 10, col + "25", col + "90");
    text(ctx, title, 88, y + 44, 16, col, "GuideMono");
    text(ctx, wire, 296, y + 44, 17, C.ink, "GuideMono", 830);
    text(ctx, note, 296, y + 78, 16, C.muted, "GuideSans", 830);
    if (idx < 3) {
      arrow(ctx, 170, y + 102, 170, y + 128, col, 3);
    }
  });

  save(canvas, "diag-query.png");
}

// 5. Encrypt: NIP-44 ChaCha20+HMAC + Silent isError=false Guard
{
  const { canvas, ctx } = makeCanvas("nip-44 & error guard", "Authenticate ciphertext and catch silent tool failures");

  // Top half: NIP-44 v2 Pipeline
  roundBox(ctx, 48, 180, 1104, 240, 18, "#10212b", C.cyan + "85", 2);
  text(ctx, "NIP-44 VERSION 2 ENCRYPTION ROUNDTRIP", 76, 216, 15, C.cyan, "GuideMono");

  const boxes = [
    ["Alice (Sender)", "privA + pubB -> ECDH", "Plaintext message", 76, C.accent],
    ["NIP-44 v2 Payload", `0x02 | nonce | ChaCha20 | HMAC`, `${proof.meta.nip44Bytes} bytes base64`, 442, C.cyan],
    ["Bob (Recipient)", "privB + pubA -> ECDH", "Exact plaintext restored", 808, C.green],
  ];
  boxes.forEach(([h, l1, l2, bx, col]) => {
    roundBox(ctx, bx, 242, 316, 146, 14, "#0b131c", col + "80", 1.5);
    text(ctx, h, bx + 20, 276, 20, col, "GuideSans");
    text(ctx, l1, bx + 20, 314, 14, C.ink, "GuideMono", 276);
    text(ctx, l2, bx + 20, 352, 16, C.muted, "GuideSans", 276);
  });
  arrow(ctx, 396, 315, 438, 315, C.cyan, 3);
  arrow(ctx, 762, 315, 804, 315, C.green, 3);

  // Bottom half: Silent isError=false Failure Guard
  roundBox(ctx, 48, 452, 1104, 254, 18, "#291522", C.rose + "95", 2);
  text(ctx, "SILENT FAILURE GUARD  (CRITICAL FOR AUTOMATIONS)", 76, 488, 15, C.rose, "GuideMono");
  text(ctx, "Why checking isError: false alone breaks agent pipelines", 76, 524, 24, C.ink, "GuideSans");

  roundBox(ctx, 76, 548, 500, 130, 14, "#150c14", C.rose + "70");
  text(ctx, 'RAW TOOL ENVELOPE ON "not-a-nostr-id":', 96, 578, 14, C.rose, "GuideMono");
  text(ctx, '{ "isError": false,', 96, 610, 16, C.amber, "GuideMono");
  text(ctx, '  "content": [{"text": "Conversion failed: ..."}] }', 96, 642, 15, C.ink, "GuideMono", 460);

  arrow(ctx, 586, 614, 636, 614, C.amber, 3.5);

  roundBox(ctx, 646, 548, 478, 130, 14, "#122119", C.green + "80");
  text(ctx, "REQUIRED AGENT VALIDATION:", 666, 578, 14, C.green, "GuideMono");
  text(ctx, "1. Check isError !== true", 666, 610, 17, C.ink, "GuideSans");
  text(ctx, "2. Reject diagnostic strings (Conversion failed)", 666, 638, 17, C.ink, "GuideSans");
  text(ctx, "3. Parse & verify expected Result payload", 666, 666, 17, C.green, "GuideSans");

  save(canvas, "diag-encrypt.png");
}

// 6. Transports: CLI Flags / JSON Stdin / MCP Stdio -> Identical Output
{
  const { canvas, ctx } = makeCanvas("transport parity", "Three interfaces, one 48-tool runtime, identical bytes");

  const inputs = [
    ["CLI Flags", "--input npub1... --target-type hex --json", "Best for interactive shell commands", C.accent],
    ["JSON Stdin", 'printf \'{"input":"npub1...","targetType":"hex"}\' | ... --stdin', "Best for scripted pipelines & jq", C.cyan],
    ["MCP Stdio", '{"jsonrpc":"2.0","method":"tools/call","params":{"name":"convertNip19"}}', "Best for MCP-native LLM hosts", C.amber],
  ];

  inputs.forEach(([title, cmd, desc, col], idx) => {
    const y = 186 + idx * 168;
    roundBox(ctx, 48, y, 640, 136, 16, C.panel, col + "88", 2);
    text(ctx, title, 74, y + 36, 22, col, "GuideSans");
    text(ctx, cmd, 74, y + 74, 15, C.ink, "GuideMono", 590);
    text(ctx, desc, 74, y + 110, 15, C.muted, "GuideSans");
    arrow(ctx, 694, y + 68, 782, 434, col, 3);
  });

  // Right converged output box
  roundBox(ctx, 792, 240, 360, 388, 20, "#10221c", C.green + "99", 2.5);
  text(ctx, "PARITY VERIFIED", 820, 282, 16, C.green, "GuideMono");
  text(ctx, "48 / 48 Tools", 820, 330, 34, C.ink, "GuideSans");
  text(ctx, "Identical schema names", 820, 368, 17, C.muted, "GuideSans");
  hLine(ctx, 820, 396, 1124, "#ffffff22", 1.5);
  text(ctx, "DECODED HEX OUTPUT:", 820, 434, 14, C.cyan, "GuideMono");
  text(ctx, proof.meta.pubHex.slice(0, 24), 820, 468, 17, C.green, "GuideMono");
  text(ctx, proof.meta.pubHex.slice(24, 48), 820, 496, 17, C.green, "GuideMono");
  text(ctx, proof.meta.pubHex.slice(48), 820, 524, 17, C.green, "GuideMono");
  text(ctx, "CLI flags == --stdin == MCP", 820, 586, 16, C.amber, "GuideMono");

  save(canvas, "diag-transports.png");
}
