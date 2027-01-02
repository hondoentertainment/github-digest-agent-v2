import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Where scans, settings, users and the audit log live. Vercel only allows writes under /tmp. */
export function resolveDataDir() {
  const fromEnv = process.env.DATA_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  if (process.env.VERCEL) return path.join("/tmp", "github-digest-data");
  return path.join(__dirname, "../../data");
}

export function dataPath(name) {
  return path.join(resolveDataDir(), name);
}
