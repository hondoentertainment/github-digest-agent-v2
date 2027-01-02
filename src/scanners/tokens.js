import { octokit } from "../utils/github.js";
import { getMaxItems } from "../utils/scanRules.js";
import { mapConcurrent } from "../utils/mapConcurrent.js";
import { createCoverage, emptyMessage } from "../utils/coverage.js";
import { fetchAll } from "../utils/fetchAll.js";
import { finishScan, REPO_CONCURRENCY } from "./shared.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const UNUSED_KEY_DAYS = 180;
const SEVERITY_RANK = { critical: 0, warning: 1, low: 2 };

async function checkOwnToken() {
  const { headers } = await octokit.rest.rateLimit.get();
  const expires = headers?.["github-authentication-token-expiration"];
  if (!expires) return [];
  const expDate = new Date(expires);
  const days = Math.floor((expDate.getTime() - Date.now()) / DAY_MS);
  if (!(days <= 7)) return [];
  return [{
    repo: "ACCOUNT-LEVEL",
    type: "pat-expiration",
    title: `The token this digest uses expires in ${days} days (${expDate.toISOString().slice(0, 10)})`,
    severity: days <= 1 ? "critical" : "warning",
    url: "https://github.com/settings/tokens",
  }];
}

/** Webhook URLs often carry a secret in the path or query, so show only the host. */
function hookName(hook) {
  try {
    return new URL(hook.config.url).host;
  } catch {
    return String(hook.id);
  }
}

export async function scanExpiredTokens(repos) {
  const coverage = createCoverage(repos);
  const own = (await coverage.run("This digest's token", "ACCOUNT-LEVEL", checkOwnToken)) ?? [];

  const perRepo = await mapConcurrent(repos, async (repo) => {
    const target = { owner: repo.owner.login, repo: repo.name };
    const [keys, hooks] = await Promise.all([
      coverage.run("Deploy keys", repo.full_name, () => fetchAll(octokit.rest.repos.listDeployKeys, target)),
      coverage.run("Webhooks", repo.full_name, () => fetchAll(octokit.rest.repos.listWebhooks, target)),
    ]);

    return [
      ...(keys ?? []).flatMap((key) => {
        // GitHub deploy keys never expire, so the risk worth flagging is one nobody uses.
        const lastSeen = new Date(key.last_used ?? key.created_at).getTime();
        const idle = Math.floor((Date.now() - lastSeen) / DAY_MS);
        if (!(idle >= UNUSED_KEY_DAYS)) return [];
        return [{
          repo: repo.full_name,
          type: "deploy-key",
          title: `Deploy key "${key.title}" has not been used for ${idle} days${key.read_only ? "" : " and can write"}`,
          severity: key.read_only ? "low" : "warning",
          url: `https://github.com/${repo.full_name}/settings/keys`,
        }];
      }),
      ...(hooks ?? []).filter((h) => h.last_response?.code >= 400).map((hook) => ({
        repo: repo.full_name,
        type: "webhook-failure",
        title: `Webhook to ${hookName(hook)} is returning ${hook.last_response.code}`,
        severity: "warning",
        url: `https://github.com/${repo.full_name}/settings/hooks/${hook.id}`,
      })),
    ];
  }, REPO_CONCURRENCY);

  const report = coverage.report();
  return finishScan({
    category: "Expired Tokens & Credentials",
    emoji: "🔑",
    found: [...own, ...perRepo.flat()].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]),
    maxItems: getMaxItems(),
    coverage: report,
    line: (i) => `• **${i.repo}** [${i.severity.toUpperCase()}] ${i.title} ([link](${i.url}))`,
    empty: emptyMessage(report, "No expiring token, idle deploy keys or failing webhooks 🔐"),
  });
}
