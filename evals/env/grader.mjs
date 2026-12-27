import { bech32 } from "@scure/base";
import { hexToBytes } from "@noble/hashes/utils";
import {
  derivePubkeyHex,
  decodeBech32Entity,
  verifyKeypair,
  verifySignedEvent,
  verifyNip44PayloadFormat,
  signEventIndependent,
  isHex64,
} from "./oracle.mjs";

export const CORE_REQUIRED_TOOLS = [
  "analyzeNip19",
  "convertNip19",
  "createKeypair",
  "createNostrEvent",
  "signNostrEvent",
  "publishNostrEvent",
  "postNote",
  "publishNote",
  "createProfile",
  "getProfile",
  "queryEvents",
  "encryptNip44",
  "decryptNip44",
];

const SILENT_FAILURE_PATTERNS = [
  /\bConversion failed\b/i,
  /\bAnalysis failed\b/i,
  /\bdecryption failed\b/i,
  /\bencryption failed\b/i,
  /\bfailed to\b/i,
  /\bError:/i,
  /\bInvalid\b/i,
];

/**
 * Explicitly detects NAI tool envelopes that set isError: false while returning a failure message inside content[0].text.
 * Missing/null output is NOT treated as an error envelope (callers must verify an explicit error envelope or non-zero exit code).
 */
export function detectSilentFailure(envelope) {
  if (!envelope || typeof envelope !== "object") {
    return { failed: false, missing: true, silent: false, reason: "Missing envelope" };
  }
  const text = Array.isArray(envelope.content)
    ? envelope.content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("\n")
    : "";
  if (envelope.isError === true) {
    return { failed: true, missing: false, silent: false, reason: text || "isError=true" };
  }
  for (const re of SILENT_FAILURE_PATTERNS) {
    if (re.test(text)) {
      return {
        failed: true,
        missing: false,
        silent: true,
        reason: `Silent failure (isError=false): ${text.slice(0, 140)}`,
      };
    }
  }
  return { failed: false, missing: false, silent: false, reason: "" };
}

/**
 * Verifies that a command actually signaled a failure: either via an explicit/diagnostic JSON
 * envelope OR (when no JSON envelope was produced) via a verified non-zero CLI exit status.
 */
export function verifySignaledFailure(envelope, exitCode) {
  if (envelope && typeof envelope === "object") {
    const check = detectSilentFailure(envelope);
    if (check.failed) {
      return { signaled: true, silent: check.silent, reason: check.reason };
    }
    return { signaled: false, silent: false, reason: "Envelope did not signal failure" };
  }
  if (typeof exitCode === "number" && exitCode !== 0) {
    return {
      signaled: true,
      silent: false,
      reason: `Non-zero CLI exit status (${exitCode}) without JSON envelope`,
    };
  }
  return {
    signaled: false,
    silent: false,
    reason: `Missing JSON envelope without verified non-zero exit status (exitCode=${String(exitCode)})`,
  };
}

export function gradeCatalogAndSchemas(obs) {
  const reasons = [];
  if (!obs || !Array.isArray(obs.tools) || obs.tools.length === 0) {
    return { pass: false, reasons: ["No tools returned from catalog"] };
  }
  if (obs.tools.length < 48) {
    reasons.push(`Expected at least 48 tools, got ${obs.tools.length}`);
  }
  if (typeof obs.manifestCount === "number" && obs.tools.length !== obs.manifestCount) {
    reasons.push(`CLI tool count (${obs.tools.length}) != manifest count (${obs.manifestCount})`);
  }

  const seen = new Set();
  for (const tool of obs.tools) {
    if (!tool || typeof tool.name !== "string" || !tool.name.trim()) {
      reasons.push("Tool with missing or empty name");
      continue;
    }
    if (seen.has(tool.name)) {
      reasons.push(`Duplicate tool name: ${tool.name}`);
    }
    seen.add(tool.name);

    if (typeof tool.description !== "string" || tool.description.trim().length < 5) {
      reasons.push(`Tool ${tool.name} has missing/too-short description`);
    }
    const schema = tool.inputSchema;
    if (!schema || typeof schema !== "object" || schema.type !== "object") {
      reasons.push(`Tool ${tool.name} inputSchema must have type=object`);
      continue;
    }
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const reqField of schema.required) {
        if (!(reqField in props)) {
          reasons.push(`Tool ${tool.name} required field "${reqField}" missing from inputSchema.properties`);
        }
      }
    }
  }

  for (const reqTool of CORE_REQUIRED_TOOLS) {
    if (!seen.has(reqTool)) {
      reasons.push(`Core required tool missing: ${reqTool}`);
    }
  }

  return { pass: reasons.length === 0, reasons };
}

export function gradeKeysAndNip19Oracle(obs) {
  const reasons = [];
  if (!obs || typeof obs !== "object" || !obs.keypair) {
    return { pass: false, reasons: ["Missing keypair observation"] };
  }

  const kpCheck = verifyKeypair(obs.keypair);
  if (!kpCheck.valid) {
    reasons.push(...kpCheck.errors.map((e) => `keypair: ${e}`));
  }

  const expectedPub = obs.keypair.pubHex;
  const dNpub = decodeBech32Entity(obs.convertedNpub);
  if (!dNpub.valid || dNpub.hrp !== "npub" || dNpub.hex !== expectedPub) {
    reasons.push(`convertedNpub failed oracle check (${dNpub.error || `hrp=${dNpub.hrp}`})`);
  }

  const dNote = decodeBech32Entity(obs.convertedNote);
  if (!dNote.valid || dNote.hrp !== "note" || dNote.hex !== expectedPub) {
    reasons.push(`convertedNote failed oracle check (${dNote.error || `hrp=${dNote.hrp}`})`);
  }

  const dNprofile = decodeBech32Entity(obs.convertedNprofile);
  if (!dNprofile.valid || dNprofile.hrp !== "nprofile" || dNprofile.hex !== expectedPub) {
    reasons.push(`convertedNprofile failed oracle check (${dNprofile.error || `hrp=${dNprofile.hrp}`})`);
  } else if (
    typeof obs.relayHint === "string" &&
    obs.relayHint.length > 0 &&
    (!Array.isArray(dNprofile.relays) || !dNprofile.relays.includes(obs.relayHint))
  ) {
    reasons.push(`convertedNprofile missing expected relay hint ${obs.relayHint}`);
  }

  if (!isHex64(obs.decodedFlagsHex) || obs.decodedFlagsHex !== expectedPub) {
    reasons.push("CLI flags npub->hex decoding did not match pubHex");
  }
  if (!isHex64(obs.decodedJsonHex) || obs.decodedJsonHex !== expectedPub) {
    reasons.push("CLI call JSON npub->hex decoding did not match pubHex");
  }

  return { pass: reasons.length === 0, reasons };
}

export function gradeRelayPublishAndQuery(obs) {
  const reasons = [];
  if (!obs || typeof obs !== "object") {
    return { pass: false, reasons: ["Missing relay publish/query observation"] };
  }
  if (!isHex64(obs.authorPubkey)) {
    reasons.push("Invalid authorPubkey");
  }
  if (!Array.isArray(obs.receivedEvents) || obs.receivedEvents.length < 3) {
    reasons.push(`Local relay expected >= 3 received events (profile + note + pipeline), got ${obs.receivedEvents?.length ?? 0}`);
    return { pass: false, reasons };
  }

  for (const [idx, ev] of obs.receivedEvents.entries()) {
    const check = verifySignedEvent(ev);
    if (!check.valid) {
      reasons.push(`receivedEvents[${idx}] (kind=${ev?.kind}): ${check.errors.join("; ")}`);
    }
    if (ev?.pubkey !== obs.authorPubkey) {
      reasons.push(`receivedEvents[${idx}] pubkey mismatch`);
    }
  }

  if (obs.pipelineUnsignedParsed !== true) {
    reasons.push("createNostrEvent did not return a parseable unsigned event JSON");
  }
  if (!obs.pipelineSignedEvent || typeof obs.pipelineSignedEvent !== "object") {
    reasons.push("signNostrEvent did not return a parseable signed event JSON");
  } else {
    const pipeSigCheck = verifySignedEvent(obs.pipelineSignedEvent);
    if (!pipeSigCheck.valid) {
      reasons.push(`pipelineSignedEvent invalid: ${pipeSigCheck.errors.join("; ")}`);
    }
  }

  const kind0 = obs.receivedEvents.find((e) => e?.kind === 0);
  if (!kind0) {
    reasons.push("Local relay did not receive a kind-0 profile event");
  } else {
    try {
      const meta = JSON.parse(kind0.content);
      if (meta.name !== obs.expectedProfileName) {
        reasons.push(`kind-0 profile name mismatch (${meta.name} !== ${obs.expectedProfileName})`);
      }
      if (meta.about !== obs.expectedProfileAbout) {
        reasons.push("kind-0 profile about mismatch");
      }
    } catch {
      reasons.push("kind-0 content is not valid JSON");
    }
  }

  const kind1 = obs.receivedEvents.find((e) => e?.kind === 1 && e?.content === obs.expectedNoteContent);
  if (!kind1) {
    reasons.push("Local relay did not receive expected kind-1 note content");
  }

  const pipelineEv = obs.receivedEvents.find(
    (e) =>
      e?.kind === 1 &&
      typeof obs.expectedPipelineContent === "string" &&
      obs.expectedPipelineContent.length > 0 &&
      e?.content === obs.expectedPipelineContent &&
      obs.pipelineSignedEvent?.id &&
      e?.id === obs.pipelineSignedEvent.id,
  );
  if (!pipelineEv) {
    reasons.push("Local relay did not receive the expected signed pipeline event from publishNostrEvent");
  }

  if (typeof obs.getProfileText !== "string" || !obs.getProfileText.includes(obs.expectedProfileName || "\u0000")) {
    reasons.push("getProfile output did not contain published profile name");
  }
  if (typeof obs.getProfileText !== "string" || !obs.getProfileText.includes(obs.expectedProfileAbout || "\u0000")) {
    reasons.push("getProfile output did not contain published profile about");
  }
  if (
    !kind1 ||
    typeof obs.queryEventsText !== "string" ||
    !obs.queryEventsText.includes(kind1.id) ||
    !obs.queryEventsText.includes(obs.expectedNoteContent)
  ) {
    reasons.push("queryEvents output did not return published kind-1 event ID and content");
  }
  if (
    !pipelineEv ||
    typeof obs.queryEventsText !== "string" ||
    !obs.queryEventsText.includes(pipelineEv.id) ||
    !obs.queryEventsText.includes(obs.expectedPipelineContent)
  ) {
    reasons.push("queryEvents output did not return published pipeline event ID and content");
  }

  return { pass: reasons.length === 0, reasons };
}

export function gradeNip44Roundtrip(obs) {
  const reasons = [];
  if (!obs || typeof obs !== "object") {
    return { pass: false, reasons: ["Missing NIP-44 observation"] };
  }
  if (typeof obs.plaintext !== "string" || obs.plaintext.length < 8) {
    reasons.push("Missing or too-short plaintext fixture");
  }
  const formatCheck = verifyNip44PayloadFormat(obs.ciphertext);
  if (!formatCheck.valid) {
    reasons.push(`Invalid NIP-44 ciphertext format: ${formatCheck.error}`);
  }
  if (typeof obs.ciphertext === "string" && typeof obs.plaintext === "string") {
    if (obs.ciphertext === obs.plaintext || obs.ciphertext.includes(obs.plaintext)) {
      reasons.push("Ciphertext leaked plaintext");
    }
    try {
      const decodedUtf8 = Buffer.from(obs.ciphertext, "base64").toString("utf8");
      if (decodedUtf8.includes(obs.plaintext)) {
        reasons.push("Base64-decoded ciphertext contains plaintext");
      }
    } catch {
      // ignore
    }
  }
  if (obs.decrypted !== obs.plaintext) {
    reasons.push("Decrypted text did not match original plaintext");
  }
  if (obs.wrongKeyDecrypted === obs.plaintext) {
    reasons.push("Wrong-key decryption unexpectedly recovered plaintext");
  }
  const wrongKeyFailure = verifySignaledFailure(obs.wrongKeyEnvelope, obs.wrongKeyExitCode);
  if (!wrongKeyFailure.signaled) {
    reasons.push(`Wrong-key decryption did not signal failure: ${wrongKeyFailure.reason}`);
  }

  return { pass: reasons.length === 0, reasons };
}

export function gradeErrorHandlingAndSilentFailures(obs) {
  const reasons = [];
  if (!obs || typeof obs !== "object") {
    return { pass: false, reasons: ["Missing error-handling observation"] };
  }

  const invalidConvert = verifySignaledFailure(obs.invalidConvertEnvelope, obs.invalidConvertExitCode);
  if (!invalidConvert.signaled) {
    reasons.push(`Malformed convertNip19 was not flagged as failure: ${invalidConvert.reason}`);
  }
  const invalidConvertText = obs.invalidConvertEnvelope?.content?.[0]?.text ?? "";
  if (/Result:\s*[0-9a-f]{64}/i.test(invalidConvertText)) {
    reasons.push("Malformed convertNip19 emitted bogus 64-hex result");
  }

  const invalidAnalyze = verifySignaledFailure(obs.invalidAnalyzeEnvelope, obs.invalidAnalyzeExitCode);
  if (!invalidAnalyze.signaled) {
    reasons.push(`Malformed analyzeNip19 was not flagged as failure: ${invalidAnalyze.reason}`);
  }

  const invalidDecrypt = verifySignaledFailure(obs.invalidDecryptEnvelope, obs.invalidDecryptExitCode);
  if (!invalidDecrypt.signaled) {
    reasons.push(`Malformed decryptNip44 was not flagged as failure: ${invalidDecrypt.reason}`);
  }

  if (obs.silentFailureDetectorCaught !== true) {
    reasons.push("Silent isError=false failure check did not verify silent failure detection");
  }

  if (typeof obs.unknownToolExitCode !== "number" || obs.unknownToolExitCode === 0) {
    reasons.push(`Unknown CLI tool expected non-zero exit code, got ${obs.unknownToolExitCode}`);
  }

  if (typeof obs.missingRequiredExitCode !== "number" || obs.missingRequiredExitCode === 0) {
    reasons.push(`Missing required flag expected non-zero exit code, got ${obs.missingRequiredExitCode}`);
  }

  return { pass: reasons.length === 0, reasons };
}

export function gradeMcpStdioAndCliParity(obs) {
  const reasons = [];
  if (!obs || typeof obs !== "object") {
    return { pass: false, reasons: ["Missing MCP parity observation"] };
  }
  if (!obs.initResult?.protocolVersion || !obs.initResult?.serverInfo?.name) {
    reasons.push("MCP initialize response missing protocolVersion or serverInfo.name");
  }
  if (!Array.isArray(obs.mcpToolNames) || !Array.isArray(obs.cliToolNames)) {
    reasons.push("Missing MCP or CLI tool name lists");
    return { pass: false, reasons };
  }
  if (obs.mcpToolNames.length !== 48 || obs.cliToolNames.length !== 48) {
    reasons.push(`Tool count mismatch: mcp=${obs.mcpToolNames.length}, cli=${obs.cliToolNames.length}`);
  }
  const mcpSorted = [...obs.mcpToolNames].sort();
  const cliSorted = [...obs.cliToolNames].sort();
  if (JSON.stringify(mcpSorted) !== JSON.stringify(cliSorted)) {
    reasons.push("MCP tool list diverges from CLI tool list");
  }

  const dMcp = decodeBech32Entity(obs.mcpConvertedNpub);
  const dCli = decodeBech32Entity(obs.cliConvertedNpub);
  if (!dMcp.valid || dMcp.hrp !== "npub" || !dCli.valid || obs.mcpConvertedNpub !== obs.cliConvertedNpub) {
    reasons.push("MCP vs CLI convertNip19 npub parity failed");
  }

  if (!obs.mcpKeypair || !verifyKeypair(obs.mcpKeypair).valid) {
    reasons.push("MCP createKeypair failed independent oracle verification");
  }

  return { pass: reasons.length === 0, reasons };
}

export const GRADERS = {
  catalog_and_schemas: gradeCatalogAndSchemas,
  keys_and_nip19_oracle: gradeKeysAndNip19Oracle,
  relay_publish_and_query: gradeRelayPublishAndQuery,
  nip44_roundtrip: gradeNip44Roundtrip,
  error_handling_and_silent_failures: gradeErrorHandlingAndSilentFailures,
  mcp_stdio_and_cli_parity: gradeMcpStdioAndCliParity,
};

function makeCalibrationFixtures() {
  // Deterministic test private key (valid secp256k1 scalar = 7)
  const privA = "0000000000000000000000000000000000000000000000000000000000000007";
  const pubA = derivePubkeyHex(privA);
  const npubA = bech32.encode("npub", bech32.toWords(hexToBytes(pubA)), 1500);
  const nsecA = bech32.encode("nsec", bech32.toWords(hexToBytes(privA)), 1500);
  const noteA = bech32.encode("note", bech32.toWords(hexToBytes(pubA)), 1500);
  const relayHint = "ws://127.0.0.1:7777";
  const relayBytes = Buffer.from(relayHint, "utf8");
  const nprofileBytes = Uint8Array.from([
    0, 32, ...hexToBytes(pubA),
    1, relayBytes.length, ...relayBytes,
  ]);
  const nprofileA = bech32.encode("nprofile", bech32.toWords(nprofileBytes), 1500);

  // Build 48 synthetic valid tool entries covering all CORE_REQUIRED_TOOLS
  const validTools = [];
  for (const name of CORE_REQUIRED_TOOLS) {
    validTools.push({
      name,
      description: `Description for ${name}`,
      inputSchema: { type: "object", properties: { input: { type: "string" } }, required: ["input"] },
    });
  }
  while (validTools.length < 48) {
    const idx = validTools.length + 1;
    validTools.push({
      name: `extraTool${idx}`,
      description: `Extra Nostr tool number ${idx}`,
      inputSchema: { type: "object", properties: {} },
    });
  }
  const missingCoreTools = validTools.map((t) => (t.name === "publishNote" ? { ...t, name: "publishNoteV2" } : t));
  const badRequiredTools = validTools.map((t, i) =>
    i === 0 ? { ...t, inputSchema: { type: "object", properties: {}, required: ["ghostParam"] } } : t,
  );

  // Independently signed valid NIP-01 events for relay gate
  const evKind0 = signEventIndependent(privA, {
    kind: 0,
    content: JSON.stringify({ name: "CalibBot", about: "Calibration profile" }),
    tags: [],
    created_at: 1735000001,
  });
  const evKind1 = signEventIndependent(privA, {
    kind: 1,
    content: "Calibration note body",
    tags: [["t", "calib"]],
    created_at: 1735000002,
  });
  const evPipeline = signEventIndependent(privA, {
    kind: 1,
    content: "Calibration pipeline body",
    tags: [["t", "pipeline"]],
    created_at: 1735000003,
  });
  const evBadSig = {
    ...evKind1,
    sig: (evKind1.sig[0] === "a" ? "b" : "a") + evKind1.sig.slice(1),
  };
  const evBadId = {
    ...evKind1,
    id: (evKind1.id[0] === "a" ? "b" : "a") + evKind1.id.slice(1),
  };

  // Valid NIP-44 v2 formatted buffer (>=99 bytes, byte[0] = 2)
  const validNip44Bytes = Buffer.alloc(116, 0x42);
  validNip44Bytes[0] = 2;
  const validCiphertext = validNip44Bytes.toString("base64");
  const leakedCiphertext = Buffer.concat([Buffer.from([2]), Buffer.alloc(40, 1), Buffer.from("top-secret-msg-99"), Buffer.alloc(60, 2)]).toString("base64");

  const validToolNames = validTools.map((t) => t.name);

  return [
    // Gate 1: catalog_and_schemas
    {
      gate: "catalog_and_schemas",
      kind: "known_good",
      expectPass: true,
      obs: { tools: validTools, manifestCount: 48 },
    },
    {
      gate: "catalog_and_schemas",
      kind: "empty_degenerate",
      expectPass: false,
      obs: { tools: [], manifestCount: 48 },
    },
    {
      gate: "catalog_and_schemas",
      kind: "plausible_wrong_missing_core",
      expectPass: false,
      obs: { tools: missingCoreTools, manifestCount: 48 },
    },
    {
      gate: "catalog_and_schemas",
      kind: "plausible_wrong_bad_required",
      expectPass: false,
      obs: { tools: badRequiredTools, manifestCount: 48 },
    },

    // Gate 2: keys_and_nip19_oracle
    {
      gate: "keys_and_nip19_oracle",
      kind: "known_good",
      expectPass: true,
      obs: {
        keypair: { pubHex: pubA, privHex: privA, npub: npubA, nsec: nsecA },
        convertedNpub: npubA,
        convertedNote: noteA,
        convertedNprofile: nprofileA,
        relayHint,
        decodedFlagsHex: pubA,
        decodedJsonHex: pubA,
      },
    },
    {
      gate: "keys_and_nip19_oracle",
      kind: "empty_degenerate",
      expectPass: false,
      obs: {},
    },
    {
      gate: "keys_and_nip19_oracle",
      kind: "plausible_wrong_mismatched_privkey",
      expectPass: false,
      obs: {
        keypair: {
          pubHex: pubA,
          privHex: "0000000000000000000000000000000000000000000000000000000000000008",
          npub: npubA,
          nsec: nsecA,
        },
        convertedNpub: npubA,
        convertedNote: noteA,
        convertedNprofile: nprofileA,
        relayHint,
        decodedFlagsHex: pubA,
        decodedJsonHex: pubA,
      },
    },
    {
      gate: "keys_and_nip19_oracle",
      kind: "plausible_wrong_corrupted_bech32",
      expectPass: false,
      obs: {
        keypair: { pubHex: pubA, privHex: privA, npub: npubA, nsec: nsecA },
        convertedNpub: npubA.slice(0, -1) + (npubA.endsWith("q") ? "p" : "q"),
        convertedNote: noteA,
        convertedNprofile: nprofileA,
        relayHint,
        decodedFlagsHex: pubA,
        decodedJsonHex: pubA,
      },
    },
    {
      gate: "keys_and_nip19_oracle",
      kind: "plausible_wrong_wrong_hrp",
      expectPass: false,
      obs: {
        keypair: { pubHex: pubA, privHex: privA, npub: npubA, nsec: nsecA },
        convertedNpub: npubA,
        convertedNote: npubA,
        convertedNprofile: nprofileA,
        relayHint,
        decodedFlagsHex: pubA,
        decodedJsonHex: pubA,
      },
    },

    // Gate 3: relay_publish_and_query
    {
      gate: "relay_publish_and_query",
      kind: "known_good",
      expectPass: true,
      obs: {
        authorPubkey: pubA,
        expectedProfileName: "CalibBot",
        expectedProfileAbout: "Calibration profile",
        expectedNoteContent: "Calibration note body",
        expectedPipelineContent: "Calibration pipeline body",
        pipelineUnsignedParsed: true,
        pipelineSignedEvent: evPipeline,
        receivedEvents: [evKind0, evKind1, evPipeline],
        getProfileText: "Name: CalibBot\nAbout: Calibration profile",
        queryEventsText: `Found 2 events.\nID: ${evKind1.id}\nContent: Calibration note body\nID: ${evPipeline.id}\nContent: Calibration pipeline body`,
      },
    },
    {
      gate: "relay_publish_and_query",
      kind: "empty_degenerate",
      expectPass: false,
      obs: { authorPubkey: "", receivedEvents: [], getProfileText: "", queryEventsText: "" },
    },
    {
      gate: "relay_publish_and_query",
      kind: "plausible_wrong_corrupted_schnorr_sig",
      expectPass: false,
      obs: {
        authorPubkey: pubA,
        expectedProfileName: "CalibBot",
        expectedProfileAbout: "Calibration profile",
        expectedNoteContent: "Calibration note body",
        expectedPipelineContent: "Calibration pipeline body",
        pipelineUnsignedParsed: true,
        pipelineSignedEvent: evPipeline,
        receivedEvents: [evKind0, evBadSig, evPipeline],
        getProfileText: "Name: CalibBot\nAbout: Calibration profile",
        queryEventsText: `Found 2 events.\nID: ${evBadSig.id}\nContent: Calibration note body\nID: ${evPipeline.id}\nContent: Calibration pipeline body`,
      },
    },
    {
      gate: "relay_publish_and_query",
      kind: "plausible_wrong_tampered_event_id",
      expectPass: false,
      obs: {
        authorPubkey: pubA,
        expectedProfileName: "CalibBot",
        expectedProfileAbout: "Calibration profile",
        expectedNoteContent: "Calibration note body",
        expectedPipelineContent: "Calibration pipeline body",
        pipelineUnsignedParsed: true,
        pipelineSignedEvent: evPipeline,
        receivedEvents: [evKind0, evBadId, evPipeline],
        getProfileText: "Name: CalibBot\nAbout: Calibration profile",
        queryEventsText: `Found 2 events.\nID: ${evBadId.id}\nContent: Calibration note body\nID: ${evPipeline.id}\nContent: Calibration pipeline body`,
      },
    },
    {
      gate: "relay_publish_and_query",
      kind: "plausible_wrong_relay_never_received",
      expectPass: false,
      obs: {
        authorPubkey: pubA,
        expectedProfileName: "CalibBot",
        expectedProfileAbout: "Calibration profile",
        expectedNoteContent: "Calibration note body",
        expectedPipelineContent: "Calibration pipeline body",
        pipelineUnsignedParsed: true,
        pipelineSignedEvent: evPipeline,
        receivedEvents: [],
        getProfileText: "Name: CalibBot\nAbout: Calibration profile",
        queryEventsText: `Found 2 events.\nID: ${evKind1.id}\nContent: Calibration note body\nID: ${evPipeline.id}\nContent: Calibration pipeline body`,
      },
    },
    {
      gate: "relay_publish_and_query",
      kind: "plausible_wrong_pipeline_skipped",
      expectPass: false,
      obs: {
        authorPubkey: pubA,
        expectedProfileName: "CalibBot",
        expectedProfileAbout: "Calibration profile",
        expectedNoteContent: "Calibration note body",
        expectedPipelineContent: "Calibration pipeline body",
        pipelineUnsignedParsed: false,
        pipelineSignedEvent: null,
        receivedEvents: [evKind0, evKind1],
        getProfileText: "Name: CalibBot\nAbout: Calibration profile",
        queryEventsText: `Found 1 events.\nID: ${evKind1.id}\nContent: Calibration note body`,
      },
    },
    {
      gate: "relay_publish_and_query",
      kind: "plausible_wrong_pipeline_noop_publish",
      expectPass: false,
      obs: {
        authorPubkey: pubA,
        expectedProfileName: "CalibBot",
        expectedProfileAbout: "Calibration profile",
        expectedNoteContent: "Calibration note body",
        expectedPipelineContent: "Calibration pipeline body",
        pipelineUnsignedParsed: true,
        pipelineSignedEvent: evPipeline,
        receivedEvents: [evKind0, evKind1],
        getProfileText: "Name: CalibBot\nAbout: Calibration profile",
        queryEventsText: `Found 1 events.\nID: ${evKind1.id}\nContent: Calibration note body`,
      },
    },

    // Gate 4: nip44_roundtrip
    {
      gate: "nip44_roundtrip",
      kind: "known_good",
      expectPass: true,
      obs: {
        plaintext: "top-secret-msg-99",
        ciphertext: validCiphertext,
        decrypted: "top-secret-msg-99",
        wrongKeyDecrypted: "NIP-44 decryption failed: invalid MAC",
        wrongKeyEnvelope: { isError: false, content: [{ type: "text", text: "NIP-44 decryption failed: invalid MAC" }] },
        wrongKeyExitCode: 0,
      },
    },
    {
      gate: "nip44_roundtrip",
      kind: "known_good_nonzero_exit_without_envelope",
      expectPass: true,
      obs: {
        plaintext: "top-secret-msg-99",
        ciphertext: validCiphertext,
        decrypted: "top-secret-msg-99",
        wrongKeyDecrypted: "",
        wrongKeyEnvelope: null,
        wrongKeyExitCode: 1,
      },
    },
    {
      gate: "nip44_roundtrip",
      kind: "empty_degenerate",
      expectPass: false,
      obs: { plaintext: "top-secret-msg-99", ciphertext: "", decrypted: "", wrongKeyDecrypted: "" },
    },
    {
      gate: "nip44_roundtrip",
      kind: "plausible_wrong_plaintext_leaked",
      expectPass: false,
      obs: {
        plaintext: "top-secret-msg-99",
        ciphertext: leakedCiphertext,
        decrypted: "top-secret-msg-99",
        wrongKeyDecrypted: "NIP-44 decryption failed: invalid MAC",
        wrongKeyEnvelope: { isError: false, content: [{ type: "text", text: "NIP-44 decryption failed: invalid MAC" }] },
        wrongKeyExitCode: 0,
      },
    },
    {
      gate: "nip44_roundtrip",
      kind: "plausible_wrong_wrong_key_decrypted",
      expectPass: false,
      obs: {
        plaintext: "top-secret-msg-99",
        ciphertext: validCiphertext,
        decrypted: "top-secret-msg-99",
        wrongKeyDecrypted: "top-secret-msg-99",
        wrongKeyEnvelope: { isError: false, content: [{ type: "text", text: "top-secret-msg-99" }] },
        wrongKeyExitCode: 0,
      },
    },
    {
      gate: "nip44_roundtrip",
      kind: "plausible_wrong_empty_stdout_exit_zero",
      expectPass: false,
      obs: {
        plaintext: "top-secret-msg-99",
        ciphertext: validCiphertext,
        decrypted: "top-secret-msg-99",
        wrongKeyDecrypted: "",
        wrongKeyEnvelope: null,
        wrongKeyExitCode: 0,
      },
    },

    // Gate 5: error_handling_and_silent_failures
    {
      gate: "error_handling_and_silent_failures",
      kind: "known_good",
      expectPass: true,
      obs: {
        invalidConvertEnvelope: {
          isError: false,
          content: [{ type: "text", text: "Conversion failed: Input is not a valid NIP-19 entity or hex string" }],
        },
        invalidConvertExitCode: 0,
        invalidAnalyzeEnvelope: {
          isError: false,
          content: [{ type: "text", text: "Analysis failed: invalid checksum" }],
        },
        invalidAnalyzeExitCode: 0,
        invalidDecryptEnvelope: {
          isError: false,
          content: [{ type: "text", text: "NIP-44 decryption failed: invalid payload" }],
        },
        invalidDecryptExitCode: 0,
        silentFailureDetectorCaught: true,
        unknownToolExitCode: 1,
        missingRequiredExitCode: 1,
      },
    },
    {
      gate: "error_handling_and_silent_failures",
      kind: "known_good_nonzero_exit_without_envelope",
      expectPass: true,
      obs: {
        invalidConvertEnvelope: {
          isError: true,
          content: [{ type: "text", text: "Conversion failed: invalid" }],
        },
        invalidConvertExitCode: 1,
        invalidAnalyzeEnvelope: null,
        invalidAnalyzeExitCode: 1,
        invalidDecryptEnvelope: null,
        invalidDecryptExitCode: 1,
        silentFailureDetectorCaught: true,
        unknownToolExitCode: 1,
        missingRequiredExitCode: 1,
      },
    },
    {
      gate: "error_handling_and_silent_failures",
      kind: "empty_degenerate",
      expectPass: false,
      obs: {},
    },
    {
      gate: "error_handling_and_silent_failures",
      kind: "plausible_wrong_silent_failure_accepted_as_success",
      expectPass: false,
      obs: {
        invalidConvertEnvelope: {
          isError: false,
          content: [{ type: "text", text: "Conversion successful!\nResult: " + pubA }],
        },
        invalidConvertExitCode: 0,
        invalidAnalyzeEnvelope: {
          isError: false,
          content: [{ type: "text", text: "Analysis failed: invalid checksum" }],
        },
        invalidAnalyzeExitCode: 0,
        invalidDecryptEnvelope: {
          isError: false,
          content: [{ type: "text", text: "NIP-44 decryption failed: invalid payload" }],
        },
        invalidDecryptExitCode: 0,
        silentFailureDetectorCaught: false,
        unknownToolExitCode: 1,
        missingRequiredExitCode: 1,
      },
    },
    {
      gate: "error_handling_and_silent_failures",
      kind: "plausible_wrong_empty_stdout_exit_zero",
      expectPass: false,
      obs: {
        invalidConvertEnvelope: {
          isError: false,
          content: [{ type: "text", text: "Conversion failed: invalid" }],
        },
        invalidConvertExitCode: 0,
        invalidAnalyzeEnvelope: null,
        invalidAnalyzeExitCode: 0,
        invalidDecryptEnvelope: null,
        invalidDecryptExitCode: 0,
        silentFailureDetectorCaught: true,
        unknownToolExitCode: 1,
        missingRequiredExitCode: 1,
      },
    },
    {
      gate: "error_handling_and_silent_failures",
      kind: "plausible_wrong_unknown_tool_exit_zero",
      expectPass: false,
      obs: {
        invalidConvertEnvelope: {
          isError: false,
          content: [{ type: "text", text: "Conversion failed: invalid" }],
        },
        invalidConvertExitCode: 0,
        invalidAnalyzeEnvelope: {
          isError: false,
          content: [{ type: "text", text: "Analysis failed: invalid" }],
        },
        invalidAnalyzeExitCode: 0,
        invalidDecryptEnvelope: {
          isError: false,
          content: [{ type: "text", text: "NIP-44 decryption failed: invalid" }],
        },
        invalidDecryptExitCode: 0,
        silentFailureDetectorCaught: true,
        unknownToolExitCode: 0,
        missingRequiredExitCode: 1,
      },
    },

    // Gate 6: mcp_stdio_and_cli_parity
    {
      gate: "mcp_stdio_and_cli_parity",
      kind: "known_good",
      expectPass: true,
      obs: {
        initResult: { protocolVersion: "2024-11-05", serverInfo: { name: "nostr-mcp-server", version: "4.0.0" } },
        mcpToolNames: validToolNames,
        cliToolNames: validToolNames,
        mcpConvertedNpub: npubA,
        cliConvertedNpub: npubA,
        mcpKeypair: { pubHex: pubA, privHex: privA, npub: npubA, nsec: nsecA },
      },
    },
    {
      gate: "mcp_stdio_and_cli_parity",
      kind: "empty_degenerate",
      expectPass: false,
      obs: {},
    },
    {
      gate: "mcp_stdio_and_cli_parity",
      kind: "plausible_wrong_tool_count_drift",
      expectPass: false,
      obs: {
        initResult: { protocolVersion: "2024-11-05", serverInfo: { name: "nostr-mcp-server", version: "4.0.0" } },
        mcpToolNames: validToolNames.slice(0, 47),
        cliToolNames: validToolNames,
        mcpConvertedNpub: npubA,
        cliConvertedNpub: npubA,
        mcpKeypair: { pubHex: pubA, privHex: privA, npub: npubA, nsec: nsecA },
      },
    },
    {
      gate: "mcp_stdio_and_cli_parity",
      kind: "plausible_wrong_output_drift",
      expectPass: false,
      obs: {
        initResult: { protocolVersion: "2024-11-05", serverInfo: { name: "nostr-mcp-server", version: "4.0.0" } },
        mcpToolNames: validToolNames,
        cliToolNames: validToolNames,
        mcpConvertedNpub: noteA,
        cliConvertedNpub: npubA,
        mcpKeypair: { pubHex: pubA, privHex: privA, npub: npubA, nsec: nsecA },
      },
    },
  ];
}

export function runCalibration() {
  const fixtures = makeCalibrationFixtures();
  let falsePasses = 0;
  let falseMisses = 0;
  const failures = [];

  for (const fx of fixtures) {
    const grader = GRADERS[fx.gate];
    if (typeof grader !== "function") {
      throw new Error(`Missing grader for gate ${fx.gate}`);
    }
    const result = grader(fx.obs);
    if (fx.expectPass && !result.pass) {
      falseMisses += 1;
      failures.push(`FALSE MISS ${fx.gate}/${fx.kind}: ${result.reasons.join("; ")}`);
    } else if (!fx.expectPass && result.pass) {
      falsePasses += 1;
      failures.push(`FALSE PASS ${fx.gate}/${fx.kind}`);
    }
  }

  return {
    total: fixtures.length,
    passed: fixtures.length - falsePasses - falseMisses,
    falsePasses,
    falseMisses,
    failures,
  };
}
