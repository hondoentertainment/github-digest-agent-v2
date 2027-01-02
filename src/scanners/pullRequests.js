import { octokit } from "../utils/github.js";
import { getMaxItems } from "../utils/scanRules.js";
import { mapConcurrent } from "../utils/mapConcurrent.js";
import { createCoverage, emptyMessage } from "../utils/coverage.js";
import { fetchAll } from "../utils/fetchAll.js";
import { finishScan, REPO_CONCURRENCY } from "./shared.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function scanOpenPRs(repos) {
  const coverage = createCoverage(repos);
  const maxItems = getMaxItems();

  const perRepo = await mapConcurrent(repos, async (repo) => {
    const rows = await coverage.run("Pull requests", repo.full_name, () =>
      fetchAll(octokit.rest.pulls.list, { owner: repo.owner.login, repo: repo.name, state: "open" })
    );
    return (rows ?? []).map((pr) => ({
      repo: repo.full_name,
      number: pr.number,
      title: pr.title,
      author: pr.user?.login ?? "ghost",
      url: pr.html_url,
      created: pr.created_at,
      ageDays: Math.floor((Date.now() - new Date(pr.created_at).getTime()) / DAY_MS),
      draft: pr.draft,
      reviewers: (pr.requested_reviewers ?? []).map((u) => u.login),
      reviewCount: null,
      labels: pr.labels.map((l) => l.name),
    }));
  }, REPO_CONCURRENCY);

  const prs = perRepo.flat().sort((a, b) => a.draft - b.draft || b.ageDays - a.ageDays);

  // Review counts cost one request each, so fetch them only for the PRs that are shown.
  await mapConcurrent(prs.slice(0, maxItems), async (pr) => {
    const [owner, repo] = pr.repo.split("/");
    const reviews = await coverage.run("Reviews", pr.repo, () =>
      fetchAll(octokit.rest.pulls.listReviews, { owner, repo, pull_number: pr.number })
    );
    pr.reviewCount = reviews ? reviews.length : null;
  }, REPO_CONCURRENCY);

  const report = coverage.report();
  return finishScan({
    category: "Open PRs Needing Review",
    emoji: "🔀",
    found: prs,
    maxItems,
    coverage: report,
    line: (p) =>
      `• **${p.repo}#${p.number}** — ${p.title} (by @${p.author}, ${p.ageDays}d old${p.draft ? ", draft" : ""}) ([link](${p.url}))`,
    empty: emptyMessage(report, "No open PRs 🎉"),
  });
}
