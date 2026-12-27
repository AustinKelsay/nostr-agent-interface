import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { startLocalRelay } from "../../evals/env/local-relay.mjs";
import {
  verifyKeypair,
  verifySignedEvent,
  verifyNip44PayloadFormat,
  decodeBech32Entity,
} from "../../evals/env/oracle.mjs";
import { detectSilentFailure, verifySignaledFailure } from "../../evals/env/grader.mjs";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "nai-guide-fixture-"));
const DISPLAY_RELAY = "ws://127.0.0.1:7777";

function execCli(args, { stdin = null, allowFailure = false, jsonOnly = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["build/app/index.js", "cli", ...args], {
      cwd: process.cwd(),
      env: {
        HOME,
        PATH: process.env.PATH,
        TMPDIR: HOME,
        LANG: "en_US.UTF-8",
        ...(jsonOnly ? { NOSTR_JSON_ONLY: "true" } : {}),
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (status) => {
      if (!allowFailure && status !== 0) {
        return reject(new Error(`CLI failed (${status}): ${stderr || stdout}`));
      }
      resolve({ status, stdout, stderr });
    });
    child.stdin.end(stdin ?? "");
  });
}

async function runCliJson(args, opts = {}) {
  const res = await execCli([...args, "--json"], opts);
  const trimmed = res.stdout.trim();
  return { ...res, json: trimmed ? JSON.parse(trimmed) : null };
}

function parseKeypairText(text) {
  return {
    pubHex: text.match(/Public Key \(hex\):\s*([0-9a-f]{64})/i)?.[1] ?? "",
    privHex: text.match(/Private Key \(hex\):\s*([0-9a-f]{64})/i)?.[1] ?? "",
    npub: text.match(/Public Key \(npub\):\s*(npub1[0-9a-z]+)/i)?.[1] ?? "",
    nsec: text.match(/Private Key \(nsec\):\s*(nsec1[0-9a-z]+)/i)?.[1] ?? "",
  };
}

function extractResultLine(env) {
  const txt = env?.content?.[0]?.text ?? "";
  return txt.match(/^Result:\s*(.+)$/m)?.[1]?.trim() ?? txt.trim();
}

function shortId(str, head = 14, tail = 10) {
  if (!str || str.length <= head + tail + 3) return str;
  return `${str.slice(0, head)}...${str.slice(-tail)}`;
}

async function probeMcpStdio(targetNpub, timeoutMs = 15000) {
  const child = spawn(process.execPath, ["build/app/index.js", "mcp"], {
    cwd: process.cwd(),
    env: { HOME, PATH: process.env.PATH, TMPDIR: HOME, LANG: "en_US.UTF-8" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let nextId = 1;
  let buffer = "";
  let closedError = null;
  const pending = new Map();

  const rejectPending = (reason) => {
    closedError = closedError ?? reason;
    for (const [id, entry] of pending) {
      pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(reason);
    }
  };

  child.on("error", (err) => rejectPending(err));
  child.on("close", (code, signal) =>
    rejectPending(
      new Error(`MCP child closed before responding (code ${code}, signal ${signal})`),
    ),
  );

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve, reject, timer } = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(timer);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      } catch {
        // ignore
      }
    }
  });
  const req = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (closedError) {
        reject(closedError);
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP request timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  try {
    const init = await req("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "nai-guide-capture", version: "1.0.0" },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }) + "\n");
    const list = await req("tools/list", {});
    const call = await req("tools/call", {
      name: "convertNip19",
      arguments: { input: targetNpub, targetType: "hex" },
    });
    return { init, toolCount: list.tools.length, decodedHex: extractResultLine(call) };
  } finally {
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
          resolve();
        }, 2000);
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }
}

function parseQueryEventsText(text) {
  const foundMatch = text.match(/^Found\s+(\d+)\s+events\./m);
  const foundCount = foundMatch ? Number(foundMatch[1]) : 0;
  const events = [];
  for (const block of text.split(/\n---\s*\n?/)) {
    const id = block.match(/^ID:\s*([0-9a-f]{64})$/m)?.[1];
    if (!id) continue;
    const kind = Number(block.match(/^Kind:\s*(\d+)$/m)?.[1] ?? NaN);
    const content = block.match(/^Content:\s*(.+)$/m)?.[1] ?? "";
    events.push({ id, kind, content });
  }
  return { foundCount, events };
}

function parseKind1NotesText(text) {
  const foundMatch = text.match(/^Found\s+(\d+)\s+notes\b/m);
  const foundCount = foundMatch ? Number(foundMatch[1]) : 0;
  const notes = [];
  for (const block of text.split(/\n---\s*\n?/)) {
    const id = block.match(/^ID:\s*([0-9a-f]{64})$/m)?.[1];
    if (!id) continue;
    const content = block.match(/^Content:\s*(.+)$/m)?.[1] ?? "";
    notes.push({ id, content });
  }
  return { foundCount, notes };
}

try {
  const relay = await startLocalRelay();
  try {
    // 1. Discover catalog & schemas
    const listRes = await runCliJson(["list-tools"]);
    const tools = listRes.json.tools;
    assert.equal(tools.length, 48);
    const profHelp = await execCli(["createProfile", "--help"], { jsonOnly: false });
    const queryHelp = await execCli(["queryEvents", "--help"], { jsonOnly: false });

    // 2. Generate ephemeral keypairs (Alice, Bob & Carol) — private keys stay in RAM only, NEVER written to disk
    const aliceKp = parseKeypairText((await runCliJson(["createKeypair", "--format", "both"])).json.content[0].text);
    const bobKp = parseKeypairText((await runCliJson(["createKeypair", "--format", "both"])).json.content[0].text);
    const carolKp = parseKeypairText((await runCliJson(["createKeypair", "--format", "both"])).json.content[0].text);
    assert.ok(verifyKeypair(aliceKp).valid, "Alice keypair must pass oracle");
    assert.ok(verifyKeypair(bobKp).valid, "Bob keypair must pass oracle");
    assert.ok(verifyKeypair(carolKp).valid, "Carol keypair must pass oracle");

    const nprofileRes = await runCliJson([
      "call",
      "convertNip19",
      JSON.stringify({ input: aliceKp.pubHex, targetType: "nprofile", relays: [DISPLAY_RELAY] }),
    ]);
    const nprofile = extractResultLine(nprofileRes.json);
    const decodedNprofile = decodeBech32Entity(nprofile);
    assert.ok(decodedNprofile.valid && decodedNprofile.hrp === "nprofile");

    const analyzeRes = await runCliJson(["analyzeNip19", "--input", aliceKp.npub]);

    // 3. Publish signed profile & notes to local ephemeral NIP-01 relay
    const profName = "NAI Field Guide Bot";
    const profAbout = "End-to-end Nostr agent verified on a local NIP-01 relay";
    const noteContent = "Signed kind-1 note published and verified via local NIP-01 relay.";

    const createProfRes = await runCliJson([
      "call",
      "createProfile",
      JSON.stringify({
        privateKey: aliceKp.privHex,
        name: profName,
        about: profAbout,
        relays: [relay.url],
      }),
    ]);

    const postNoteRes = await runCliJson([
      "call",
      "postNote",
      JSON.stringify({
        privateKey: aliceKp.privHex,
        content: noteContent,
        tags: [["t", "nai-guide"]],
        relays: [relay.url],
      }),
    ]);

    // Also exercise explicit createNostrEvent -> signNostrEvent -> publishNostrEvent
    const pipelineContent = "Explicit 3-step event: create -> sign -> publish";
    const unsignedRes = await runCliJson([
      "call",
      "createNostrEvent",
      JSON.stringify({
        kind: 1,
        content: pipelineContent,
        tags: [["t", "nip01"]],
        pubkey: aliceKp.pubHex,
      }),
    ]);
    const unsignedEv = JSON.parse(unsignedRes.json.content[0].text.match(/\{[\s\S]*\}/)[0]);
    const signedRes = await runCliJson([
      "call",
      "signNostrEvent",
      JSON.stringify({ privateKey: aliceKp.privHex, event: unsignedEv }),
    ]);
    const signedEv = JSON.parse(signedRes.json.content[0].text.match(/\{[\s\S]*\}/)[0]);
    assert.ok(verifySignedEvent(signedEv).valid, "Signed event must pass independent Schnorr check");
    await runCliJson([
      "call",
      "publishNostrEvent",
      JSON.stringify({ signedEvent: signedEv, relays: [relay.url] }),
    ]);

    const receivedKind0 = relay.receivedEvents.find((e) => e.kind === 0);
    const receivedKind1 = relay.receivedEvents.find((e) => e.kind === 1 && e.content === noteContent);
    const receivedPipeline = relay.receivedEvents.find((e) => e.kind === 1 && e.id === signedEv.id);
    assert.ok(receivedKind0 && verifySignedEvent(receivedKind0).valid);
    assert.ok(receivedKind1 && verifySignedEvent(receivedKind1).valid);
    assert.ok(receivedPipeline && verifySignedEvent(receivedPipeline).valid);

    // 4. Query profile & events back from the local relay and validate actual responses
    const getProfRes = await runCliJson([
      "call",
      "getProfile",
      JSON.stringify({ pubkey: aliceKp.npub, relays: [relay.url] }),
    ]);
    assert.ok(!detectSilentFailure(getProfRes.json).failed, "getProfile returned failure");
    const getProfText = getProfRes.json?.content?.[0]?.text ?? "";
    const parsedProfName = getProfText.match(/^Name:\s*(.+)$/m)?.[1]?.trim() ?? "";
    const parsedProfAbout = getProfText.match(/^About:\s*(.+)$/m)?.[1]?.trim() ?? "";
    assert.equal(parsedProfName, profName, "getProfile Name did not match published profile");
    assert.equal(parsedProfAbout, profAbout, "getProfile About did not match published profile");
    const validatedProfileLines = getProfText
      .split("\n")
      .filter((l) => /^(Name|Display Name|About):/.test(l));
    assert.ok(validatedProfileLines.length >= 2, "getProfile output missing expected metadata lines");

    const queryEvRes = await runCliJson([
      "call",
      "queryEvents",
      JSON.stringify({ authors: [aliceKp.pubHex], kinds: [1], relays: [relay.url] }),
    ]);
    assert.ok(!detectSilentFailure(queryEvRes.json).failed, "queryEvents returned failure");
    const parsedQuery = parseQueryEventsText(queryEvRes.json?.content?.[0]?.text ?? "");
    assert.equal(parsedQuery.foundCount, 2, "queryEvents did not report 2 events");
    assert.equal(parsedQuery.events.length, 2, "queryEvents did not parse 2 event blocks");
    const queriedNote = parsedQuery.events.find(
      (e) => e.id === receivedKind1.id && e.kind === 1 && e.content === noteContent,
    );
    const queriedPipeline = parsedQuery.events.find(
      (e) => e.id === signedEv.id && e.kind === 1 && e.content === pipelineContent,
    );
    assert.ok(queriedNote, "queryEvents response missing published postNote kind-1 event");
    assert.ok(queriedPipeline, "queryEvents response missing published 3-step pipeline event");

    const kind1Res = await runCliJson([
      "call",
      "getKind1Notes",
      JSON.stringify({ pubkey: aliceKp.npub, limit: 5, relays: [relay.url] }),
    ]);
    assert.ok(!detectSilentFailure(kind1Res.json).failed, "getKind1Notes returned failure");
    const parsedKind1 = parseKind1NotesText(kind1Res.json?.content?.[0]?.text ?? "");
    assert.equal(parsedKind1.foundCount, 2, "getKind1Notes did not report 2 notes");
    assert.ok(
      parsedKind1.notes.some((n) => n.id === receivedKind1.id && n.content === noteContent),
      "getKind1Notes response missing published kind-1 note",
    );
    assert.ok(
      parsedKind1.notes.some((n) => n.id === signedEv.id && n.content === pipelineContent),
      "getKind1Notes response missing published pipeline note",
    );

    // 5. NIP-44 encrypt/decrypt + wrong-key MAC rejection + silent failure detection
    const secretMessage = "Agent handoff token: relay-sync-verified";
    const encRes = await runCliJson([
      "call",
      "encryptNip44",
      JSON.stringify({
        privateKey: aliceKp.privHex,
        recipientPubkey: bobKp.npub,
        plaintext: secretMessage,
      }),
    ]);
    const ciphertext = encRes.json.content[0].text.trim();
    const nip44Meta = verifyNip44PayloadFormat(ciphertext);
    assert.ok(nip44Meta.valid);
    assert.ok(!ciphertext.includes(secretMessage), "Ciphertext must not contain plaintext");
    assert.ok(
      !Buffer.from(ciphertext, "base64").toString("utf8").includes(secretMessage),
      "Decoded ciphertext must not contain plaintext",
    );

    const decRes = await runCliJson([
      "call",
      "decryptNip44",
      JSON.stringify({
        privateKey: bobKp.privHex,
        senderPubkey: aliceKp.npub,
        ciphertext,
      }),
    ]);
    const decrypted = decRes.json.content[0].text.trim();
    assert.equal(decrypted, secretMessage);

    const wrongKeyRes = await runCliJson(
      [
        "call",
        "decryptNip44",
        JSON.stringify({
          privateKey: carolKp.privHex,
          senderPubkey: aliceKp.npub,
          ciphertext,
        }),
      ],
      { allowFailure: true },
    );
    const wrongKeyText = (wrongKeyRes.json?.content?.[0]?.text ?? "").trim();
    assert.notEqual(wrongKeyText, secretMessage, "Wrong-key decryption must not recover plaintext");
    const wrongKeyCheck = verifySignaledFailure(wrongKeyRes.json, wrongKeyRes.status);
    assert.ok(
      wrongKeyCheck.signaled,
      `Wrong-key NIP-44 decryption did not signal failure: ${wrongKeyCheck.reason}`,
    );

    const badConvertRes = await runCliJson(
      ["convertNip19", "--input", "not-a-nostr-id", "--target-type", "hex"],
      { allowFailure: true },
    );
    const silentCheck = detectSilentFailure(badConvertRes.json);
    assert.ok(silentCheck.failed && silentCheck.silent);

    // 6. Transport parity: CLI flags, JSON stdin, and live MCP stdio server
    const flagsHex = extractResultLine(
      (await runCliJson(["convertNip19", "--input", aliceKp.npub, "--target-type", "hex"])).json,
    );
    const stdinHex = extractResultLine(
      (
        await runCliJson(["convertNip19", "--stdin"], {
          stdin: JSON.stringify({ input: aliceKp.npub, targetType: "hex" }),
        })
      ).json,
    );
    const mcp = await probeMcpStdio(aliceKp.npub);
    assert.equal(flagsHex, aliceKp.pubHex);
    assert.equal(stdinHex, aliceKp.pubHex);
    assert.equal(mcp.decodedHex, aliceKp.pubHex);
    assert.equal(mcp.toolCount, 48);

    const proof = {
      meta: {
        toolCount: tools.length,
        relayExample: DISPLAY_RELAY,
        pubHex: aliceKp.pubHex,
        npub: aliceKp.npub,
        nprofile,
        bobNpub: bobKp.npub,
        kind0Id: receivedKind0.id,
        kind1Id: receivedKind1.id,
        pipelineEventId: signedEv.id,
        nip44Bytes: nip44Meta.byteLength,
        mcpServerName: mcp.init.serverInfo.name,
        mcpProtocolVersion: mcp.init.protocolVersion,
      },
      "diag-discover": {
        image: "diag-discover.png",
        tag: "Diagram · 48-tool catalog",
        top: "Six Nostr domains exposed behind one schema contract",
        lines: [
          "48 tools registered across CLI, HTTP API, and MCP stdio",
          "Every tool carries a JSON Schema validated before execution",
        ],
        mark: 0,
      },
      "list-tools": {
        command: "node build/app/index.js cli list-tools --json",
        tag: "CLI discovery · 48 tools",
        top: "48 tools returned in deterministic order",
        lines: [
          `toolCount: ${tools.length}`,
          "keys & NIP-19: createKeypair, convertNip19, analyzeNip19",
          "relay & notes: createProfile, postNote, queryEvents, getProfile",
          "crypto & DMs:  encryptNip44, decryptNip44, sendDmNip44",
        ],
        mark: 0,
      },
      "schema-help": {
        command: "node build/app/index.js cli queryEvents --help",
        tag: "Schema inspection · CLI help",
        top: "Inspect camelCase and kebab-case flags before calling",
        lines: queryHelp.stdout
          .split("\n")
          .filter((l) => /--authors|--kinds|--ids|--relays|--limit/.test(l))
          .slice(0, 4)
          .map((l) => l.trim()),
        mark: 0,
      },
      "diag-keys": {
        image: "diag-keys.png",
        tag: "Diagram · Key boundary",
        top: "Derive secp256k1 keys locally; keep nsec out of logs",
        lines: [
          "Private scalar stays in environment/secret store only",
          "Share npub or nprofile with peers and relays",
        ],
        mark: 0,
      },
      "keypair-safe": {
        command: "node build/app/index.js cli createKeypair --format both --json",
        tag: "createKeypair · nsec redacted",
        top: "secp256k1 keypair verified by independent oracle",
        lines: [
          `Public Key (hex):  ${shortId(aliceKp.pubHex, 18, 12)}`,
          `Public Key (npub): ${shortId(aliceKp.npub, 20, 12)}`,
          "Private Key (hex): [REDACTED — never log or commit]",
          "Private Key (nsec): [REDACTED — store in vault/env]",
        ],
        mark: 1,
      },
      "nip19-nprofile": {
        command: `node build/app/index.js cli convertNip19 --input ${aliceKp.pubHex} --target-type nprofile --relays '["${DISPLAY_RELAY}"]' --json`,
        tag: "convertNip19 · TLV nprofile",
        top: "Encode pubkey + relay routing hint into one pointer",
        lines: [
          "Conversion successful!",
          "Target: nprofile (TLV type 0 = pubkey, type 1 = relay)",
          `Result: ${shortId(nprofile, 24, 14)}`,
          `Oracle check: HRP=nprofile, relay=${DISPLAY_RELAY}`,
        ],
        mark: 2,
      },
      "diag-publish": {
        image: "diag-publish.png",
        tag: "Diagram · NIP-01 publish flow",
        top: "Create, SHA-256 hash, BIP-340 Schnorr sign, and send",
        lines: [
          "Local relay validates and returns OK for kind-0 and kind-1",
          "Independent oracle verifies id hash + Schnorr signature",
        ],
        mark: 1,
      },
      "publish-profile": {
        command: `node build/app/index.js cli createProfile --private-key "$NOSTR_PRIVKEY" --name "${profName}" --about "${profAbout}" --relays '["${DISPLAY_RELAY}"]' --json`,
        tag: "createProfile · kind 0",
        top: "Profile published to 1/1 local relays",
        lines: [
          "Kind: 0 (NIP-01 profile metadata)",
          `Event ID: ${shortId(receivedKind0.id, 20, 12)}`,
          `Name: ${profName}`,
          "Oracle: SHA-256 ID valid · BIP-340 Schnorr signature valid",
        ],
        mark: 3,
      },
      "publish-note": {
        command: `node build/app/index.js cli postNote --private-key "$NOSTR_PRIVKEY" --content "${noteContent}" --tags '[["t","nai-guide"]]' --relays '["${DISPLAY_RELAY}"]' --json`,
        tag: "postNote · kind 1",
        top: "Note published to 1/1 local relays",
        lines: [
          `Note ID: ${shortId(receivedKind1.id, 20, 12)}`,
          `Author:  ${shortId(aliceKp.npub, 20, 10)}`,
          `Content: "${noteContent}"`,
          "Relay ACK: [\"OK\", event_id, true, \"\"] · Schnorr valid",
        ],
        mark: 3,
      },
      "diag-query": {
        image: "diag-query.png",
        tag: "Diagram · Relay REQ/EOSE",
        top: "Filter stored events by author, kind, and limit",
        lines: [
          "REQ sends narrow filter; relay streams matching EVENTs + EOSE",
          "getProfile reads kind 0; queryEvents & getKind1Notes read notes",
        ],
        mark: 0,
      },
      "query-profile": {
        command: `node build/app/index.js cli getProfile --pubkey "$NOSTR_NPUB" --relays '["${DISPLAY_RELAY}"]' --json`,
        tag: "getProfile · local relay read",
        top: "Profile metadata fetched back from local relay",
        lines: validatedProfileLines.concat([`Source relay: ${DISPLAY_RELAY}`]),
        mark: 0,
      },
      "query-events": {
        command: `node build/app/index.js cli queryEvents --authors "[\\"$NOSTR_PUBKEY\\"]" --kinds '[1]' --relays '["${DISPLAY_RELAY}"]' --json`,
        tag: "queryEvents · kind 1 filter",
        top: `Found ${parsedQuery.foundCount} signed kind-1 events for this author`,
        lines: [
          `ID: ${shortId(queriedNote.id, 22, 12)}`,
          `Content: ${queriedNote.content}`,
          `Pipeline ID: ${shortId(queriedPipeline.id, 18, 12)}`,
          `getKind1Notes verified: ${parsedKind1.foundCount} notes · EOSE received`,
        ],
        mark: 1,
      },
      "diag-encrypt": {
        image: "diag-encrypt.png",
        tag: "Diagram · NIP-44 & error guard",
        top: "Encrypt with ChaCha20+HMAC and inspect every envelope",
        lines: [
          "NIP-44 v2 binds sender/recipient keys + MAC authentication",
          "Never treat isError=false alone as success — parse payload",
        ],
        mark: 1,
      },
      "nip44-roundtrip": {
        command: `CT=$(node build/app/index.js cli encryptNip44 --private-key "$ALICE_KEY" --recipient-pubkey "$BOB_NPUB" --plaintext "${secretMessage}") && node build/app/index.js cli decryptNip44 --private-key "$BOB_KEY" --sender-pubkey "$ALICE_NPUB" --ciphertext "$CT" && node build/app/index.js cli decryptNip44 --private-key "$CAROL_KEY" --sender-pubkey "$ALICE_NPUB" --ciphertext "$CT"`,
        tag: "encryptNip44 -> decryptNip44",
        top: "NIP-44 v2 ciphertext decrypts to exact plaintext",
        lines: [
          `Ciphertext (v2, ${nip44Meta.byteLength}B): ${shortId(ciphertext, 24, 12)}`,
          `Decrypted by Bob: ${decrypted}`,
          "Plaintext in ciphertext: false · Wrong-key MAC: rejected",
        ],
        mark: 1,
      },
      "silent-failure": {
        command: "node build/app/index.js cli convertNip19 --input not-a-nostr-id --target-type hex --json",
        tag: "Silent failure guard · isError=false",
        top: "isError is false even though conversion failed",
        lines: [
          `isError: ${String(badConvertRes.json.isError)}`,
          `content[0].text: ${badConvertRes.json.content[0].text}`,
          "Guard rule: reject if text lacks Result: or reports failure",
        ],
        mark: 1,
      },
      "diag-transports": {
        image: "diag-transports.png",
        tag: "Diagram · Transport parity",
        top: "One tool runtime serves CLI flags, JSON stdin, and MCP",
        lines: [
          "CLI flags (--target-type), JSON stdin (targetType), MCP JSON-RPC",
          "All three expose the same 48 tools and return identical outputs",
        ],
        mark: 1,
      },
      "transport-cli": {
        command: `printf '{"input":"%s","targetType":"hex"}' "${aliceKp.npub}" | node build/app/index.js cli convertNip19 --stdin --json`,
        tag: "CLI flags & --stdin parity",
        top: "Named flags and piped JSON decode to the exact same bytes",
        lines: [
          `Flags (--input / --target-type): ${shortId(flagsHex, 18, 12)}`,
          `Stdin ({"input","targetType"}):  ${shortId(stdinHex, 18, 12)}`,
          `Exact 64-hex match: ${String(flagsHex === stdinHex && flagsHex === aliceKp.pubHex)}`,
        ],
        mark: 2,
      },
      "transport-mcp": {
        command: "node build/app/index.js mcp  # JSON-RPC 2.0 over stdio",
        tag: "MCP stdio · JSON-RPC 2.0",
        top: "MCP initialize, tools/list, and tools/call match CLI",
        lines: [
          `serverInfo: ${mcp.init.serverInfo.name} (${mcp.init.protocolVersion})`,
          `tools/list count: ${mcp.toolCount} (matches CLI 48/48)`,
          `tools/call convertNip19: ${shortId(mcp.decodedHex, 18, 12)}`,
          `CLI == MCP output parity: ${String(mcp.decodedHex === flagsHex)}`,
        ],
        mark: 3,
      },
    };

    // Strict command hygiene, PII & secret scrub assertions before writing proof.json
    for (const [key, entry] of Object.entries(proof)) {
      if (key === "meta" || !entry?.command) continue;
      assert.ok(
        !entry.command.includes("...") && !entry.command.includes("…"),
        `Command "${key}" must not contain truncated identifiers: ${entry.command}`,
      );
      assert.ok(
        !/'[^']*\$[A-Z_][A-Z0-9_]*[^']*'/.test(entry.command),
        `Command "${key}" must not place shell variables inside single quotes: ${entry.command}`,
      );
    }

    const serialized = JSON.stringify(proof, null, 2) + "\n";
    assert.ok(!serialized.includes("/Users/"), "PII check failed: local /Users/ path leaked");
    assert.ok(!serialized.includes(aliceKp.privHex), "Secret leak: Alice privHex found in proof.json");
    assert.ok(!serialized.includes(aliceKp.nsec), "Secret leak: Alice nsec found in proof.json");
    assert.ok(!serialized.includes(bobKp.privHex), "Secret leak: Bob privHex found in proof.json");
    assert.ok(!serialized.includes(bobKp.nsec), "Secret leak: Bob nsec found in proof.json");
    assert.ok(!serialized.includes(carolKp.privHex), "Secret leak: Carol privHex found in proof.json");
    assert.ok(!serialized.includes(carolKp.nsec), "Secret leak: Carol nsec found in proof.json");
    assert.ok(!/nsec1[0-9a-z]{20,}/i.test(serialized), "Secret leak: raw nsec string found in proof.json");

    fs.writeFileSync("guides/fixtures/proof.json", serialized);
    console.log("Wrote guides/fixtures/proof.json with live CLI, local relay, NIP-44, and MCP stdio evidence (0 secrets, 0 PII).");
  } finally {
    await relay.close();
  }
} finally {
  fs.rmSync(HOME, { recursive: true, force: true });
}
