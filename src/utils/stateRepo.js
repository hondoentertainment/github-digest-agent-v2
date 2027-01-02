import { octokit } from "./github.js";

/**
 * Optional memory in a private GitHub repo (STATE_REPO=owner/name), so history
 * survives hosts without a disk and the daily job shares it with the dashboard.
 *   state.json  { latest: full scan, history: older scans, counts only }
 *   skips.json  plan steps the owner decided not to do
 */

const MAX_HISTORY = 90;
const CATEGORIES = ["builds", "prs", "security", "tokens", "issues", "branches"];

let privateChecked = null;

function target() {
  const raw = process.env.STATE_REPO?.trim();
  if (!raw) return null;
  const m = /^([\w.-]+)\/([\w.-]+)$/.exec(raw);
  if (!m) throw new Error("STATE_REPO must look like owner/name.");
  return { owner: m[1], repo: m[2] };
}

export const isStateRepoConfigured = () => Boolean(process.env.STATE_REPO?.trim());

/** Scans list leaked secrets and private repo names, so a public repo is refused every time. */
async function privateTarget() {
  const at = target();
  const key = `${at.owner}/${at.repo}`;
  if (privateChecked?.key !== key || Date.now() - privateChecked.at > 60_000) {
    const { data } = await octokit.rest.repos.get(at);
    if (data.private !== true) throw new Error("STATE_REPO is public. Use a private repo, because scans name private repos and leaked secrets.");
    privateChecked = { key, at: Date.now() };
  }
  return at;
}

async function readJson(at, path) {
  try {
    const { data } = await octokit.rest.repos.getContent({ ...at, path, mediaType: { format: "raw" } });
    return JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
  } catch (err) {
    if (err?.status === 404) return null;
    throw err;
  }
}

async function shaOf(at, path) {
  try {
    return (await octokit.rest.repos.getContent({ ...at, path })).data.sha;
  } catch (err) {
    if (err?.status === 404) return undefined;
    throw err;
  }
}

/** Read, change, write. The sha is taken before the read, so a write by someone else is refused and retried. */
async function updateJson(path, change) {
  const at = await privateTarget();
  for (let attempt = 0; ; attempt++) {
    const sha = await shaOf(at, path);
    const value = change(sha ? await readJson(at, path) : null);
    try {
      await octokit.rest.repos.createOrUpdateFileContents({
        ...at,
        path,
        sha,
        message: `Update ${path}`,
        content: Buffer.from(JSON.stringify(value)).toString("base64"),
      });
      return value;
    } catch (err) {
      if (attempt >= 2 || (err?.status !== 409 && err?.status !== 422)) throw err;
    }
  }
}

const compact = (scan) => ({
  meta: { ...scan.meta, countsOnly: true },
  ...Object.fromEntries(
    CATEGORIES.filter((k) => scan[k]).map((k) => [
      k,
      { category: scan[k].category, emoji: scan[k].emoji, count: scan[k].count, items: [], summary: "Only the counts of this scan were kept." },
    ])
  ),
});

/** @returns {Promise<{ latest: object|null, history: object[], skips: object }>} */
export async function readState() {
  const at = await privateTarget();
  const [state, skips] = await Promise.all([readJson(at, "state.json"), readJson(at, "skips.json")]);
  return { latest: state?.latest ?? null, history: state?.history ?? [], skips: skips ?? {} };
}

export async function writeScanState(scan) {
  await updateJson("state.json", (state) => {
    const older = [...(state?.latest ? [compact(state.latest)] : []), ...(state?.history ?? [])].filter(
      (s) => s.meta.lastRun !== scan.meta.lastRun
    );
    return { latest: scan, history: older.slice(0, MAX_HISTORY) };
  });
}

/** @param {(skips: object) => object} change */
export const updateSkipState = (change) => updateJson("skips.json", (skips) => change(skips ?? {}));

/** A short reason that never names the repo, since job logs of public repos are public. */
export function stateProblem(err) {
  if (err?.status === 404) return "the token cannot see STATE_REPO";
  if (err?.status === 403) return "the token may not write to STATE_REPO";
  return err?.status ? `GitHub returned ${err.status} for STATE_REPO` : err?.message ?? "STATE_REPO failed";
}
