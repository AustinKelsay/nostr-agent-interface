import fs from "node:fs";
import { isDeepStrictEqual } from "node:util";
const hex = "0".repeat(63) + "1";
const npub = "npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqshp52w2";
const note = "note1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsxthhhz";
function cli({ exec }, ...args) {
  const r = exec(process.execPath, [
    "build/app/index.js",
    "cli",
    ...args,
    "--json",
  ]);
  if (r.stderr.trim()) throw Error("Unexpected CLI diagnostics");
  return JSON.parse(r.stdout);
}
function conversion(ctx, ...args) {
  const response = cli(ctx, ...args);
  if (response.isError || response.content.length !== 1)
    throw Error("Unexpected conversion envelope");
  const text = response.content[0].text;
  return text.match(/^Result: (.+)$/m)?.[1] ?? text.trim();
}
export const suite = {
  project: "nostr-agent-interface",
  inputs: ["artifacts/tools.json", "package-lock.json"],
  summary:
    "Local CLI discovery, NIP-19 reference conversions and JSON dispatch. No relay or wallet.",
  cases: [
    {
      id: "catalog",
      title: "Compare tool names, help and input schemas",
      expected: { count: 48, match: true },
      wrong: { count: 48, match: false },
      measure(ctx) {
        const actual = cli(ctx, "list-tools").tools.sort((a, b) =>
          a.name.localeCompare(b.name),
        );
        const expected = JSON.parse(
          fs.readFileSync("artifacts/tools.json", "utf8"),
        ).tools;
        return {
          observed: {
            count: actual.length,
            match: isDeepStrictEqual(actual, expected),
          },
        };
      },
    },
    {
      id: "encode",
      title: "Distinguish a public key and an event ID",
      expected: { key: npub, event: note },
      wrong: { key: npub, event: npub },
      measure(ctx) {
        const encode = (type) =>
          conversion(
            ctx,
            "convertNip19",
            "--input",
            hex,
            "--target-type",
            type,
          );
        return { observed: { key: encode("npub"), event: encode("note") } };
      },
    },
    {
      id: "dispatch",
      title: "Decode through both CLI interfaces",
      expected: { flags: hex, json: hex },
      wrong: { flags: hex, json: npub },
      measure(ctx) {
        return {
          observed: {
            flags: conversion(
              ctx,
              "convertNip19",
              "--input",
              npub,
              "--target-type",
              "hex",
            ),
            json: conversion(
              ctx,
              "call",
              "convertNip19",
              JSON.stringify({ input: npub, targetType: "hex" }),
            ),
          },
        };
      },
    },
    {
      id: "invalid",
      title: "Read the result of a malformed public identifier",
      expected: {
        message:
          "Conversion failed: Input is not a valid NIP-19 entity or hex string",
      },
      wrong: { message: "Conversion successful!" },
      measure(ctx) {
        return {
          observed: {
            message: conversion(
              ctx,
              "convertNip19",
              "--input",
              "not-a-nostr-id",
              "--target-type",
              "hex",
            ),
          },
        };
      },
    },
  ],
};
