import { octokit } from "../utils/github.js";
import { meetsThreshold, getMaxItems } from "../utils/scanRules.js";
import { mapConcurrent } from "../utils/mapConcurrent.js";
import { createCoverage, emptyMessage } from "../utils/coverage.js";
import { fetchAll } from "../utils/fetchAll.js";
import { finishScan, REPO_CONCURRENCY } from "./shared.js";

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, unknown: 3, low: 4 };
// Code scanning grades non-security rules as error/warning/note instead of high/medium/low.
const RULE_SEVERITY = { error: "high", warning: "medium", note: "low" };

export async function scanSecurityAlerts(repos) {
  const coverage = createCoverage(repos);

  const perRepo = await mapConcurrent(repos, async (repo) => {
    const params = { owner: repo.owner.login, repo: repo.name, state: "open" };
    const [dependabot, codeScanning, secrets] = await Promise.all([
      coverage.run("Dependabot alerts", repo.full_name, () => fetchAll(octokit.rest.dependabot.listAlertsForRepo, params)),
      coverage.run("Code scanning", repo.full_name, () => fetchAll(octokit.rest.codeScanning.listAlertsForRepo, params)),
      coverage.run("Secret scanning", repo.full_name, () => fetchAll(octokit.rest.secretScanning.listAlertsForRepo, params)),
    ]);

    return [
      ...(dependabot ?? []).map((a) => ({
        repo: repo.full_name,
        type: "dependabot",
        severity: a.security_advisory?.severity || "unknown",
        package: a.security_vulnerability?.package?.name || "unknown",
        ecosystem: a.security_vulnerability?.package?.ecosystem ?? null,
        title: a.security_advisory?.summary || "Vulnerability detected",
        fixedIn: a.security_vulnerability?.first_patched_version?.identifier ?? null,
        manifestPath: a.dependency?.manifest_path ?? null,
        url: a.html_url,
        created: a.created_at,
      })),
      ...(codeScanning ?? []).map((a) => ({
        repo: repo.full_name,
        type: "code-scanning",
        severity: a.rule?.security_severity_level || RULE_SEVERITY[a.rule?.severity] || "unknown",
        package: a.rule?.id || "",
        title: a.rule?.description || "Code scanning alert",
        url: a.html_url,
        created: a.created_at,
      })),
      ...(secrets ?? []).map((a) => ({
        repo: repo.full_name,
        type: "secret-scanning",
        severity: "critical",
        package: a.secret_type_display_name || a.secret_type,
        title: `Exposed ${a.secret_type_display_name || a.secret_type}`,
        url: a.html_url,
        created: a.created_at,
      })),
    ].filter((a) => meetsThreshold(a.severity));
  }, REPO_CONCURRENCY);

  const rank = (a) => SEVERITY_RANK[a.severity] ?? SEVERITY_RANK.unknown;
  const report = coverage.report();
  const dependabotOff = report.checks.find((c) => c.label === "Dependabot alerts")?.off ?? 0;
  return finishScan({
    category: "Security Alerts & Dependabot",
    emoji: "🛡️",
    // Within a severity, leaked secrets come first: they are exploitable right now.
    found: perRepo.flat().sort(
      (a, b) => rank(a) - rank(b) || (b.type === "secret-scanning") - (a.type === "secret-scanning")
    ),
    maxItems: getMaxItems(),
    coverage: report,
    line: (a) => `• **${a.repo}** [${a.severity.toUpperCase()}] ${a.title} (${a.package}, ${a.type}) ([link](${a.url}))`,
    empty: emptyMessage(
      report,
      dependabotOff
        ? `No alerts, but Dependabot alerts are switched off on ${dependabotOff} of ${repos.length} repos ⚠️`
        : "No security alerts 🔒"
    ),
  });
}
