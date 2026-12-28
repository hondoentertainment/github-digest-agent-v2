import { octokit } from "../utils/github.js";
import { getStaleBranchDays, getMaxItems } from "../utils/scanRules.js";
import { mapConcurrent } from "../utils/mapConcurrent.js";
import { createCoverage, emptyMessage } from "../utils/coverage.js";
import { fetchAll } from "../utils/fetchAll.js";
import { finishScan, REPO_CONCURRENCY } from "./shared.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const COMMIT_CONCURRENCY = 5;

/** A branch can be deleted while the scan runs; that is not a gap. Any other error is. */
async function getCommit(params) {
  try {
    return (await octokit.rest.repos.getCommit(params)).data;
  } catch (err) {
    if (err?.status === 404 || err?.status === 422) return null;
    throw err;
  }
}

export async function scanStaleBranches(repos) {
  const staleDays = getStaleBranchDays();
  const cutoff = Date.now() - staleDays * DAY_MS;
  const coverage = createCoverage(repos);

  const perRepo = await mapConcurrent(repos, async (repo) => {
    const target = { owner: repo.owner.login, repo: repo.name };

    const stale = await coverage.run("Branches", repo.full_name, async () => {
      const branches = await fetchAll(octokit.rest.repos.listBranches, target);
      const others = branches.filter((b) => b.name !== repo.default_branch);
      return mapConcurrent(others, async (branch) => {
        const commit = await getCommit({ ...target, ref: branch.commit.sha });
        if (!commit) return null;
        const last = new Date(commit.commit.committer?.date || commit.commit.author?.date);
        if (!(last.getTime() < cutoff)) return null;
        return {
          repo: repo.full_name,
          branch: branch.name,
          lastCommit: last.toISOString(),
          ageDays: Math.floor((Date.now() - last.getTime()) / DAY_MS),
          author: commit.commit.author?.name || "unknown",
          url: `https://github.com/${repo.full_name}/tree/${branch.name.split("/").map(encodeURIComponent).join("/")}`,
          protected: branch.protected,
        };
      }, COMMIT_CONCURRENCY);
    });

    return (stale ?? []).filter(Boolean);
  }, REPO_CONCURRENCY);

  const report = coverage.report();
  return finishScan({
    category: "Stale Branches",
    emoji: "🌿",
    found: perRepo.flat().sort((a, b) => b.ageDays - a.ageDays),
    maxItems: getMaxItems(),
    coverage: report,
    line: (b) =>
      `• **${b.repo}** — \`${b.branch}\` (${b.ageDays}d stale, last by ${b.author}${b.protected ? " ⚠️ protected" : ""}) ([link](${b.url}))`,
    empty: emptyMessage(report, `No branches older than ${staleDays} days 🧹`),
  });
}
