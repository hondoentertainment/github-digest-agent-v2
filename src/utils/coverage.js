/**
 * Records what each scanner could and could not check, so that "nothing found"
 * is never confused with "never looked".
 *
 * Outcomes per repo and check:
 *   ok      GitHub answered
 *   off     the feature is switched off for the repo (nothing to look at)
 *   denied  the token may not read it
 *   failed  rate limit, network or server error
 */

const OFF_PATTERN = /disabled|not enabled|must be enabled|no analysis found|no default branch|is empty/i;
const RATE_LIMIT_PATTERN = /rate limit|abuse detection/i;

/** @returns {{ outcome: "off"|"denied"|"failed", reason: string }} */
export function classifyError(err) {
  const status = err?.status;
  const message = String(err?.message ?? "");
  const remaining = err?.response?.headers?.["x-ratelimit-remaining"];

  if (status === 429 || (status === 403 && (remaining === "0" || RATE_LIMIT_PATTERN.test(message)))) {
    return { outcome: "failed", reason: "GitHub rate limit reached" };
  }
  if ([403, 404, 409, 410, 422].includes(status) && OFF_PATTERN.test(message)) {
    return { outcome: "off", reason: "feature is switched off" };
  }
  if (status === 401 || status === 403 || status === 404) {
    return { outcome: "denied", reason: "token is not allowed to read this" };
  }
  return { outcome: "failed", reason: status ? `GitHub returned ${status}` : "could not reach GitHub" };
}

export function createCoverage(repos) {
  /** @type {Map<string, { ok: number, off: number, gaps: Map<string, string[]> }>} */
  const checks = new Map();
  const incomplete = new Set();

  const entry = (label) => {
    if (!checks.has(label)) checks.set(label, { ok: 0, off: 0, gaps: new Map() });
    return checks.get(label);
  };

  return {
    /** Runs one check on one repo. Returns null when GitHub did not answer. */
    async run(label, repoName, call) {
      const row = entry(label);
      try {
        const value = await call();
        row.ok++;
        return value;
      } catch (err) {
        const { outcome, reason } = classifyError(err);
        if (outcome === "off") {
          row.off++;
        } else {
          incomplete.add(repoName);
          row.gaps.set(reason, [...(row.gaps.get(reason) ?? []), repoName]);
        }
        return null;
      }
    },
    report() {
      return {
        reposTotal: repos.length,
        reposChecked: repos.filter((r) => !incomplete.has(r.full_name)).length,
        checks: [...checks].map(([label, c]) => ({ label, ok: c.ok, off: c.off })),
        gaps: [...checks].flatMap(([label, c]) =>
          [...c.gaps].map(([reason, names]) => ({ check: label, reason, repos: names }))
        ),
      };
    },
  };
}

/** The line to show when a scanner found nothing. Only claims "clean" for what was really checked. */
export function emptyMessage(coverage, clean) {
  const { reposTotal, reposChecked, checks } = coverage;
  if (reposTotal > 0 && reposChecked < reposTotal) {
    return `Nothing found, but ${reposTotal - reposChecked} of ${reposTotal} repos could not be fully checked ⚠️`;
  }
  if (reposTotal > 0 && checks.length > 0 && checks.every((c) => c.ok === 0)) {
    return `Not switched on for any of ${reposTotal} repos, so nothing was checked ⚠️`;
  }
  return clean;
}

/** One line per gap, with counts only. Safe to print in public CI logs. */
export function describeGaps(scan) {
  return Object.values(scan)
    .flatMap((cat) => cat?.coverage?.gaps ?? [])
    .map((g) => `${g.check}: ${g.repos.length} repo(s) not checked (${g.reason})`);
}
