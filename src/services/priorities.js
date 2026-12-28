/**
 * Decides what matters most in a scan, using fixed rules. Used for the email's
 * "do first" list, and as the summary whenever no AI provider is available.
 */

const RECENT_MS = 24 * 60 * 60 * 1000;
export const CATEGORY_KEYS = ["security", "builds", "tokens", "issues", "prs", "branches"];

export function isRecent(item, now = Date.now()) {
  const created = new Date(item?.created ?? NaN).getTime();
  return now - created < RECENT_MS;
}

export function itemTitle(category, item) {
  switch (category) {
    case "builds":
      return item.conclusion === "switched off"
        ? `${item.workflow}: schedule switched off by GitHub`
        : `${item.workflow} failing on ${item.branch}`;
    case "prs":
    case "issues":
      return `#${item.number} ${item.title}`;
    case "branches":
      return `${item.branch} (${item.ageDays} days old)`;
    default:
      return item.title;
  }
}

function advice(category, item) {
  if (category === "security") {
    if (item.type === "secret-scanning") return "Revoke this credential, then remove it from the code";
    if (item.type === "dependabot") return item.fixedIn ? `Update ${item.package} to ${item.fixedIn}` : `Review ${item.package}; no fixed version yet`;
    return "Review this code scanning alert";
  }
  if (category === "tokens") return item.type === "pat-expiration" ? "Create a new token before this one expires" : "Check this credential";
  if (category === "builds") return item.conclusion === "switched off" ? "Open the workflow and choose Enable, or remove the schedule" : "Open the failed run";
  if (category === "issues") return "Triage this bug";
  return "Review or close this pull request";
}

function score(category, item) {
  if (category === "security") {
    if (item.type === "secret-scanning") return 100;
    return { critical: 90, high: 70, unknown: 45, medium: 40, low: 10 }[item.severity] ?? 45;
  }
  if (category === "tokens") return item.type === "pat-expiration" ? (item.severity === "critical" ? 95 : 65) : 25;
  if (category === "builds") {
    if (item.conclusion === "switched off") return 35;
    return item.isDefaultBranch ? 80 : 50;
  }
  if (category === "issues") return item.isBug ? 55 : 0;
  if (category === "prs") return item.draft ? 0 : Math.min(38, 15 + (item.ageDays ?? 0) / 2);
  return 0;
}

export function rankPriorities(scan, limit = 5) {
  const ranked = CATEGORY_KEYS.flatMap((category) =>
    (scan?.[category]?.items ?? []).map((item) => ({
      category,
      repo: item.repo,
      title: itemTitle(category, item),
      url: item.url,
      advice: advice(category, item),
      score: score(category, item),
    }))
  )
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score);

  // One noisy repo should not fill the whole list with the same kind of finding.
  const seen = new Map();
  const spread = ranked.filter((p) => {
    const key = `${p.category}:${p.repo}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    return seen.get(key) <= 2;
  });
  return spread.slice(0, limit);
}

export function summarizeWithRules(scan) {
  const top = rankPriorities(scan, 4);
  const gaps = Object.values(scan ?? {}).some((c) => c?.coverage?.gaps?.length);
  if (!top.length) {
    return {
      source: "rules",
      topOfMind: gaps
        ? "Nothing urgent in what could be checked, but some repos could not be read."
        : "Nothing urgent. No leaked secrets, failing builds or open bugs were found.",
      actions: [],
      categoryInsights: {},
    };
  }
  const where = (p) => (p.repo === "ACCOUNT-LEVEL" ? "" : `${p.repo}: `);
  const [first, ...rest] = top;
  return {
    source: "rules",
    topOfMind: `${where(first)}${first.title}. ${first.advice}.`,
    actions: rest.map((p) => `${where(p)}${p.title}. ${p.advice}.`),
    categoryInsights: {},
  };
}
