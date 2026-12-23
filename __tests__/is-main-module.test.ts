import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isMainModule } from "../utils/is-main-module.js";

test("npm symlinks start only the selected entry point", () => {
  const dir = mkdtempSync(join(tmpdir(), "nai-bin-"));
  try {
    const app = join(process.cwd(), "app/index.ts");
    const mcp = join(process.cwd(), "index.ts");
    for (const [name, target] of [["nostr-agent-interface", app], ["nostr-mcp-server", mcp]]) {
      const link = join(dir, name);
      symlinkSync(target, link);
      expect(isMainModule(pathToFileURL(app).href, link)).toBe(target === app);
      expect(isMainModule(pathToFileURL(mcp).href, link)).toBe(target === mcp);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
