import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// npm links both binaries into .bin. Node resolves the module URL but leaves
// the symlink in argv[1], so compare the underlying files.
export function isMainModule(moduleUrl: string, entrypoint = process.argv[1]): boolean {
  if (!entrypoint) return false;
  try {
    return realpathSync(entrypoint) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    // An importing process can have a non-file entrypoint (e.g. node -e).
    return false;
  }
}
