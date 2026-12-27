import http from "node:http";
import { pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";

/**
 * Independent, zero-external-service ephemeral NIP-01 WebSocket relay for hermetic evals.
 * Binds 127.0.0.1:0, implements EVENT, REQ/EOSE, CLOSE, filter matching, and clean teardown.
 */
function matchesFilter(event, filter) {
  if (!filter || typeof filter !== "object") return true;
  if (Array.isArray(filter.ids) && filter.ids.length > 0) {
    if (!filter.ids.some((prefix) => event.id === prefix || event.id.startsWith(prefix))) {
      return false;
    }
  }
  if (Array.isArray(filter.authors) && filter.authors.length > 0) {
    if (!filter.authors.some((prefix) => event.pubkey === prefix || event.pubkey.startsWith(prefix))) {
      return false;
    }
  }
  if (Array.isArray(filter.kinds) && filter.kinds.length > 0) {
    if (!filter.kinds.includes(event.kind)) return false;
  }
  if (typeof filter.since === "number" && event.created_at < filter.since) {
    return false;
  }
  if (typeof filter.until === "number" && event.created_at > filter.until) {
    return false;
  }
  for (const [key, values] of Object.entries(filter)) {
    if (key.startsWith("#") && key.length === 2 && Array.isArray(values) && values.length > 0) {
      const tagName = key.slice(1);
      const eventTags = Array.isArray(event.tags) ? event.tags : [];
      const hasMatch = eventTags.some(
        (tag) => Array.isArray(tag) && tag[0] === tagName && values.includes(tag[1]),
      );
      if (!hasMatch) return false;
    }
  }
  return true;
}

function matchesAnyFilter(event, filters) {
  if (!Array.isArray(filters) || filters.length === 0) return true;
  return filters.some((f) => matchesFilter(event, f));
}

export async function startLocalRelay({ port = 0, host = "127.0.0.1" } = {}) {
  const eventsById = new Map();
  const receivedEvents = [];
  const subscriptions = new Map(); // ws -> Map<subId, filters[]>

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        name: "nai-eval-local-relay",
        description: "Ephemeral hermetic NIP-01 relay for NAI evaluation",
        supported_nips: [1],
      }),
    );
  });

  const wss = new WebSocketServer({ server });

  wss.on("connection", (ws) => {
    const subs = new Map();
    subscriptions.set(ws, subs);

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch {
        ws.send(JSON.stringify(["NOTICE", "invalid JSON"]));
        return;
      }
      if (!Array.isArray(msg) || msg.length < 2) {
        ws.send(JSON.stringify(["NOTICE", "invalid message format"]));
        return;
      }

      const [type, ...rest] = msg;
      if (type === "EVENT") {
        const ev = rest[0];
        if (!ev || typeof ev !== "object" || typeof ev.id !== "string") {
          ws.send(JSON.stringify(["OK", "", false, "invalid: missing event id"]));
          return;
        }
        // Store raw event as received so the independent oracle can verify crypto
        eventsById.set(ev.id, ev);
        receivedEvents.push(ev);
        ws.send(JSON.stringify(["OK", ev.id, true, ""]));

        // Broadcast to active subscriptions
        for (const [client, clientSubs] of subscriptions.entries()) {
          if (client.readyState !== 1) continue;
          for (const [subId, filters] of clientSubs.entries()) {
            if (matchesAnyFilter(ev, filters)) {
              client.send(JSON.stringify(["EVENT", subId, ev]));
            }
          }
        }
        return;
      }

      if (type === "REQ") {
        const [subId, ...filters] = rest;
        if (typeof subId !== "string" || !subId) {
          ws.send(JSON.stringify(["NOTICE", "invalid subscription id"]));
          return;
        }
        subs.set(subId, filters);

        const all = Array.from(eventsById.values()).sort((a, b) => {
          if (b.created_at !== a.created_at) return b.created_at - a.created_at;
          return String(a.id).localeCompare(String(b.id));
        });

        // Respect per-filter limit if provided
        const matched = new Map();
        const activeFilters = filters.length > 0 ? filters : [{}];
        for (const filter of activeFilters) {
          let count = 0;
          const limit =
            typeof filter.limit === "number" && filter.limit >= 0
              ? filter.limit
              : Infinity;
          for (const ev of all) {
            if (count >= limit) break;
            if (matchesFilter(ev, filter)) {
              matched.set(ev.id, ev);
              count += 1;
            }
          }
        }

        for (const ev of matched.values()) {
          ws.send(JSON.stringify(["EVENT", subId, ev]));
        }
        ws.send(JSON.stringify(["EOSE", subId]));
        return;
      }

      if (type === "CLOSE") {
        const [subId] = rest;
        subs.delete(subId);
        return;
      }

      ws.send(JSON.stringify(["NOTICE", `unsupported command: ${String(type)}`]));
    });

    ws.on("close", () => {
      subscriptions.delete(ws);
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  const address = server.address();
  const boundPort = typeof address === "object" && address ? address.port : 0;
  const url = `ws://${host}:${boundPort}`;

  return {
    url,
    port: boundPort,
    get receivedEvents() {
      return receivedEvents.slice();
    },
    get storedEvents() {
      return Array.from(eventsById.values());
    },
    async close() {
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
      }
      await new Promise((resolve) => wss.close(() => resolve()));
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  let port = 7777;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port" && args[i + 1] !== undefined) {
      port = Number(args[i + 1]);
      i += 1;
    } else if (args[i].startsWith("--port=")) {
      port = Number(args[i].slice("--port=".length));
    } else if (args[i] === "--help" || args[i] === "-h") {
      console.log("Usage: node evals/env/local-relay.mjs [--port 7777]");
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${args[i]}`);
      process.exit(1);
    }
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Invalid --port value: ${port}`);
    process.exit(1);
  }
  const relay = await startLocalRelay({ port, host: "127.0.0.1" });
  console.log(`Local NIP-01 relay listening on ${relay.url} (press Ctrl+C to stop)`);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await relay.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
