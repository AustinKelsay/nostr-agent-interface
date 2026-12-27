import fs from "node:fs";
import { spawn } from "node:child_process";
import { startLocalRelay } from "./local-relay.mjs";
import { GRADERS, detectSilentFailure } from "./grader.mjs";

function tryParseJsonObject(text) {
  const match = (text ?? "").match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseJsonOutput(stdout) {
  const trimmed = stdout.trim();
  if (!trimmed) throw new Error("Empty stdout from CLI");
  return JSON.parse(trimmed);
}

async function runCliJson(ctx, args, allowFailure = false) {
  const res = await ctx.exec(
    process.execPath,
    ["build/app/index.js", "cli", ...args, "--json"],
    { allowFailure },
  );
  if (!allowFailure && res.stderr.trim()) {
    throw new Error(`Unexpected CLI stderr: ${res.stderr.trim().slice(0, 300)}`);
  }
  return { ...res, json: res.stdout.trim() ? parseJsonOutput(res.stdout) : null };
}

function extractResultLine(envelope) {
  const text = envelope?.content?.[0]?.text ?? "";
  return text.match(/^Result:\s*(.+)$/m)?.[1]?.trim() ?? text.trim();
}

function parseKeypairText(text) {
  return {
    pubHex: text.match(/Public Key \(hex\):\s*([0-9a-f]{64})/i)?.[1] ?? "",
    privHex: text.match(/Private Key \(hex\):\s*([0-9a-f]{64})/i)?.[1] ?? "",
    npub: text.match(/Public Key \(npub\):\s*(npub1[0-9a-z]+)/i)?.[1] ?? "",
    nsec: text.match(/Private Key \(nsec\):\s*(nsec1[0-9a-z]+)/i)?.[1] ?? "",
  };
}

/**
 * Minimal real JSON-RPC 2.0 client over MCP stdio (newline-delimited JSON messages).
 */
async function runMcpStdioSession(home, fn) {
  const child = spawn(process.execPath, ["build/app/index.js", "mcp"], {
    cwd: process.cwd(),
    env: {
      HOME: home,
      PATH: process.env.PATH,
      TMPDIR: home,
      LANG: "en_US.UTF-8",
    },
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
      entry.reject(reason);
    }
  };

  child.on("error", (err) => rejectPending(err));
  child.on("close", (code, signal) =>
    rejectPending(new Error(`MCP child closed before responding (code ${code}, signal ${signal})`)),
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
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      } catch {
        // ignore non-JSON diagnostic lines if any
      }
    }
  });

  function request(method, params = {}) {
    if (closedError) return Promise.reject(closedError);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP request timeout: ${method}`));
      }, 15000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  function notify(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  try {
    return await fn({ request, notify });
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

export const suite = {
  project: "nostr-agent-interface",
  inputs: [
    "evals/env/grader.mjs",
    "evals/env/oracle.mjs",
    "evals/env/local-relay.mjs",
    "artifacts/tools.json",
    "package-lock.json",
  ],
  environmentName: "hermetic-local-nip01-relay-and-mcp-stdio",
  summary:
    "All 6 hermetic hard gates passed against an ephemeral local NIP-01 relay, independent secp256k1/bech32 oracle, NIP-44 crypto roundtrip, silent-failure checks, and live MCP stdio parity.",
  cases: [
    {
      id: "catalog_and_schemas",
      title: "Verify all 48 tools, unique names, descriptions, and input schemas",
      grade: GRADERS.catalog_and_schemas,
      async measure(ctx) {
        const res = await runCliJson(ctx, ["list-tools"]);
        const manifest = JSON.parse(fs.readFileSync("artifacts/tools.json", "utf8"));
        const tools = Array.isArray(res.json?.tools) ? res.json.tools : [];
        return {
          observed: {
            tools,
            manifestCount: manifest.toolCount,
          },
          toolsExercised: ["list-tools"],
          metrics: [["catalog_tool_count", tools.length]],
        };
      },
    },
    {
      id: "keys_and_nip19_oracle",
      title: "Generate keypair and verify NIP-19 conversions with independent oracle",
      grade: GRADERS.keys_and_nip19_oracle,
      async measure(ctx) {
        const kpRes = await runCliJson(ctx, ["createKeypair", "--format", "both"]);
        const keypair = parseKeypairText(kpRes.json?.content?.[0]?.text ?? "");
        const relayHint = "ws://127.0.0.1:7777";

        const npubRes = await runCliJson(ctx, [
          "convertNip19",
          "--input",
          keypair.pubHex,
          "--target-type",
          "npub",
        ]);
        const noteRes = await runCliJson(ctx, [
          "convertNip19",
          "--input",
          keypair.pubHex,
          "--target-type",
          "note",
        ]);
        const nprofileRes = await runCliJson(ctx, [
          "call",
          "convertNip19",
          JSON.stringify({
            input: keypair.pubHex,
            targetType: "nprofile",
            relays: [relayHint],
          }),
        ]);
        const flagsHexRes = await runCliJson(ctx, [
          "convertNip19",
          "--input",
          keypair.npub,
          "--target-type",
          "hex",
        ]);
        const jsonHexRes = await runCliJson(ctx, [
          "call",
          "convertNip19",
          JSON.stringify({ input: keypair.npub, targetType: "hex" }),
        ]);

        return {
          observed: {
            keypair,
            convertedNpub: extractResultLine(npubRes.json),
            convertedNote: extractResultLine(noteRes.json),
            convertedNprofile: extractResultLine(nprofileRes.json),
            relayHint,
            decodedFlagsHex: extractResultLine(flagsHexRes.json),
            decodedJsonHex: extractResultLine(jsonHexRes.json),
          },
          toolsExercised: ["createKeypair", "convertNip19"],
        };
      },
    },
    {
      id: "relay_publish_and_query",
      title: "Publish signed profile and note to local NIP-01 relay, verify signatures, and query back",
      grade: GRADERS.relay_publish_and_query,
      async measure(ctx) {
        const relay = await startLocalRelay();
        try {
          const kpRes = await runCliJson(ctx, ["createKeypair", "--format", "both"]);
          const keypair = parseKeypairText(kpRes.json?.content?.[0]?.text ?? "");

          const expectedProfileName = "NAI Hermetic Agent";
          const expectedProfileAbout = "Verified against an ephemeral local NIP-01 relay";
          const expectedNoteContent = "Hermetic eval kind-1 note signed and verified independently.";
          const expectedPipelineContent =
            "Pipeline event via createNostrEvent + signNostrEvent + publishNostrEvent";
          const toolsExercised = [
            "createKeypair",
            "createProfile",
            "postNote",
            "createNostrEvent",
          ];

          await runCliJson(ctx, [
            "call",
            "createProfile",
            JSON.stringify({
              privateKey: keypair.privHex,
              name: expectedProfileName,
              about: expectedProfileAbout,
              relays: [relay.url],
            }),
          ]);

          await runCliJson(ctx, [
            "call",
            "postNote",
            JSON.stringify({
              privateKey: keypair.privHex,
              content: expectedNoteContent,
              tags: [["t", "nai-eval"]],
              relays: [relay.url],
            }),
          ]);

          // Also exercise createNostrEvent -> signNostrEvent -> publishNostrEvent pipeline
          const unsignedRes = await runCliJson(ctx, [
            "call",
            "createNostrEvent",
            JSON.stringify({
              kind: 1,
              content: expectedPipelineContent,
              tags: [["t", "pipeline"]],
              pubkey: keypair.pubHex,
            }),
          ]);
          const pipelineUnsignedEvent = tryParseJsonObject(unsignedRes.json?.content?.[0]?.text ?? "");
          let pipelineSignedEvent = null;
          if (pipelineUnsignedEvent) {
            toolsExercised.push("signNostrEvent");
            const signedRes = await runCliJson(ctx, [
              "call",
              "signNostrEvent",
              JSON.stringify({
                privateKey: keypair.privHex,
                event: pipelineUnsignedEvent,
              }),
            ]);
            pipelineSignedEvent = tryParseJsonObject(signedRes.json?.content?.[0]?.text ?? "");
            if (pipelineSignedEvent) {
              toolsExercised.push("publishNostrEvent");
              await runCliJson(ctx, [
                "call",
                "publishNostrEvent",
                JSON.stringify({
                  signedEvent: pipelineSignedEvent,
                  relays: [relay.url],
                }),
              ]);
            }
          }

          toolsExercised.push("getProfile", "queryEvents");

          const profileRes = await runCliJson(ctx, [
            "call",
            "getProfile",
            JSON.stringify({
              pubkey: keypair.npub,
              relays: [relay.url],
            }),
          ]);

          const queryRes = await runCliJson(ctx, [
            "call",
            "queryEvents",
            JSON.stringify({
              authors: [keypair.pubHex],
              kinds: [1],
              relays: [relay.url],
            }),
          ]);

          return {
            observed: {
              authorPubkey: keypair.pubHex,
              expectedProfileName,
              expectedProfileAbout,
              expectedNoteContent,
              expectedPipelineContent,
              pipelineUnsignedParsed: Boolean(pipelineUnsignedEvent),
              pipelineSignedEvent,
              receivedEvents: relay.receivedEvents,
              getProfileText: profileRes.json?.content?.[0]?.text ?? "",
              queryEventsText: queryRes.json?.content?.[0]?.text ?? "",
            },
            toolsExercised,
            metrics: [["relay_events_verified", relay.receivedEvents.length]],
          };
        } finally {
          await relay.close();
        }
      },
    },
    {
      id: "nip44_roundtrip",
      title: "Encrypt and decrypt NIP-44 messages between ephemeral keypairs and reject wrong key",
      grade: GRADERS.nip44_roundtrip,
      async measure(ctx) {
        const [aliceRes, bobRes, carolRes] = await Promise.all([
          runCliJson(ctx, ["createKeypair", "--format", "both"]),
          runCliJson(ctx, ["createKeypair", "--format", "both"]),
          runCliJson(ctx, ["createKeypair", "--format", "both"]),
        ]);
        const alice = parseKeypairText(aliceRes.json?.content?.[0]?.text ?? "");
        const bob = parseKeypairText(bobRes.json?.content?.[0]?.text ?? "");
        const carol = parseKeypairText(carolRes.json?.content?.[0]?.text ?? "");
        const plaintext = "hermetic-nip44-secret-payload-v2-check";

        const encRes = await runCliJson(ctx, [
          "call",
          "encryptNip44",
          JSON.stringify({
            privateKey: alice.privHex,
            recipientPubkey: bob.pubHex,
            plaintext,
          }),
        ]);
        const ciphertext = (encRes.json?.content?.[0]?.text ?? "").trim();

        const decRes = await runCliJson(ctx, [
          "call",
          "decryptNip44",
          JSON.stringify({
            privateKey: bob.privHex,
            senderPubkey: alice.pubHex,
            ciphertext,
          }),
        ]);
        const decrypted = (decRes.json?.content?.[0]?.text ?? "").trim();

        const wrongRes = await runCliJson(
          ctx,
          [
            "call",
            "decryptNip44",
            JSON.stringify({
              privateKey: carol.privHex,
              senderPubkey: alice.pubHex,
              ciphertext,
            }),
          ],
          true,
        );

        return {
          observed: {
            plaintext,
            ciphertext,
            decrypted,
            wrongKeyDecrypted: (wrongRes.json?.content?.[0]?.text ?? "").trim(),
            wrongKeyEnvelope: wrongRes.json,
            wrongKeyExitCode: wrongRes.status,
          },
          toolsExercised: ["createKeypair", "encryptNip44", "decryptNip44"],
        };
      },
    },
    {
      id: "error_handling_and_silent_failures",
      title: "Reject malformed inputs safely and detect silent isError=false failures",
      grade: GRADERS.error_handling_and_silent_failures,
      async measure(ctx) {
        const kpRes = await runCliJson(ctx, ["createKeypair", "--format", "both"]);
        const keypair = parseKeypairText(kpRes.json?.content?.[0]?.text ?? "");

        const invalidConvertRes = await runCliJson(
          ctx,
          ["convertNip19", "--input", "not-a-nostr-id", "--target-type", "hex"],
          true,
        );
        const invalidAnalyzeRes = await runCliJson(
          ctx,
          ["analyzeNip19", "--input", "npub1invalidchecksum0000"],
          true,
        );
        const invalidDecryptRes = await runCliJson(
          ctx,
          [
            "call",
            "decryptNip44",
            JSON.stringify({
              privateKey: keypair.privHex,
              senderPubkey: keypair.pubHex,
              ciphertext: "not-valid-nip44!!!",
            }),
          ],
          true,
        );
        const unknownToolRes = await ctx.exec(
          process.execPath,
          ["build/app/index.js", "cli", "noSuchToolEver", "--json"],
          { allowFailure: true },
        );
        const missingReqRes = await ctx.exec(
          process.execPath,
          ["build/app/index.js", "cli", "convertNip19", "--input", keypair.npub, "--json"],
          { allowFailure: true },
        );

        const silentCheck = detectSilentFailure(invalidConvertRes.json);

        return {
          observed: {
            invalidConvertEnvelope: invalidConvertRes.json,
            invalidConvertExitCode: invalidConvertRes.status,
            invalidAnalyzeEnvelope: invalidAnalyzeRes.json,
            invalidAnalyzeExitCode: invalidAnalyzeRes.status,
            invalidDecryptEnvelope: invalidDecryptRes.json,
            invalidDecryptExitCode: invalidDecryptRes.status,
            silentFailureDetectorCaught: silentCheck.failed && silentCheck.silent,
            unknownToolExitCode: unknownToolRes.status,
            missingRequiredExitCode: missingReqRes.status,
          },
          toolsExercised: ["convertNip19", "analyzeNip19", "decryptNip44"],
        };
      },
    },
    {
      id: "mcp_stdio_and_cli_parity",
      title: "Verify MCP stdio server initialize, tools/list, and tools/call parity with CLI",
      grade: GRADERS.mcp_stdio_and_cli_parity,
      async measure(ctx) {
        const testHex = "0000000000000000000000000000000000000000000000000000000000000007";
        const [cliListRes, cliConvRes] = await Promise.all([
          runCliJson(ctx, ["list-tools"]),
          runCliJson(ctx, ["convertNip19", "--input", testHex, "--target-type", "npub"]),
        ]);
        const cliToolNames = (cliListRes.json?.tools ?? []).map((t) => t.name);
        const cliConvertedNpub = extractResultLine(cliConvRes.json);

        const mcp = await runMcpStdioSession(ctx.home, async ({ request, notify }) => {
          const initResult = await request("initialize", {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "nai-eval-harness", version: "1.0.0" },
          });
          notify("notifications/initialized", {});

          const listResult = await request("tools/list", {});
          const convResult = await request("tools/call", {
            name: "convertNip19",
            arguments: { input: testHex, targetType: "npub" },
          });
          const kpResult = await request("tools/call", {
            name: "createKeypair",
            arguments: { format: "both" },
          });

          return {
            initResult,
            mcpToolNames: (listResult?.tools ?? []).map((t) => t.name),
            mcpConvertedNpub: extractResultLine(convResult),
            mcpKeypair: parseKeypairText(kpResult?.content?.[0]?.text ?? ""),
          };
        });

        return {
          observed: {
            ...mcp,
            cliToolNames,
            cliConvertedNpub,
          },
          toolsExercised: ["mcp:initialize", "mcp:tools/list", "convertNip19", "createKeypair"],
        };
      },
    },
  ],
};
