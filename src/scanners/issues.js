import { octokit } from "../utils/github.js";
import { getMaxItems } from "../utils/scanRules.js";
import { mapConcurrent } from "../utils/mapConcurrent.js";
import { createCoverage, emptyMessage } from "../utils/coverage.js";
import { fetchAll } from "../utils/fetchAll.js";
import { finishScan, REPO_CONCURRENCY } from "./shared.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const BUG_LABELS = new Set(["bug", "defect", "error", "p0", "p1", "critical", "urgent"]);

export async function scanOpenIssues(repos) {
  const coverage = createCoverage(repos);

  const perRepo = await mapConcurrent(repos, async (repo) => {
    const rows = await coverage.run("Issues", repo.full_name, () =>
      fetchAll(octokit.rest.issues.listForRepo, { owner: repo.owner.login, repo: repo.name, state: "open" })
    );

    return (rows ?? [])
      .filter((i) => !i.pull_request)
      .map((issue) => {
        const labels = issue.labels.map((l) => (typeof l === "string" ? l : l.name));
        return {
          repo: repo.full_name,
          number: issue.number,
          title: issue.title,
          author: issue.user?.login ?? "ghost",
          url: issue.html_url,
          created: issue.created_at,
          ageDays: Math.floor((Date.now() - new Date(issue.created_at).getTime()) / DAY_MS),
          labels,
          isBug: labels.some((l) => BUG_LABELS.has(String(l).toLowerCase())),
          assignees: (issue.assignees ?? []).map((a) => a.login),
          commentCount: issue.comments,
        };
      });
  }, REPO_CONCURRENCY);

  const report = coverage.report();
  return finishScan({
    category: "Open Issues & Bugs",
    emoji: "🐛",
    found: perRepo.flat().sort((a, b) => b.isBug - a.isBug || b.ageDays - a.ageDays),
    maxItems: getMaxItems(),
    coverage: report,
    line: (i) =>
      `• **${i.repo}#${i.number}** — ${i.title}${i.isBug ? " 🐛" : ""} (${i.ageDays}d old, ${i.commentCount} comments) ([link](${i.url}))`,
    empty: emptyMessage(report, "No open issues 🎉"),
  });
}
