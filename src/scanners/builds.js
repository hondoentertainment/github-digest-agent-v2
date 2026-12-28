import { octokit } from "../utils/github.js";
import { getBuildWindowHours, getMaxItems } from "../utils/scanRules.js";
import { mapConcurrent } from "../utils/mapConcurrent.js";
import { createCoverage, emptyMessage } from "../utils/coverage.js";
import { fetchAll } from "../utils/fetchAll.js";
import { finishScan, REPO_CONCURRENCY } from "./shared.js";

const FAILING = new Set(["failure", "timed_out", "startup_failure"]);

/** Keep only the newest finished run of each workflow and branch, so a fixed build is not reported. */
function stillFailing(runs) {
  const newest = new Map();
  for (const run of runs) {
    if (!run.conclusion || run.conclusion === "skipped" || run.conclusion === "cancelled") continue;
    const key = `${run.workflow_id ?? run.name}:${run.head_branch}`;
    const seen = newest.get(key);
    if (!seen || new Date(run.created_at) > new Date(seen.created_at)) newest.set(key, run);
  }
  return [...newest.values()].filter((run) => FAILING.has(run.conclusion));
}

export async function scanFailedBuilds(repos) {
  const windowHours = getBuildWindowHours();
  const coverage = createCoverage(repos);
  const since = new Date(Date.now() - windowHours * 60 * 60 * 1000).toISOString();

  const perRepo = await mapConcurrent(repos, async (repo) => {
    const target = { owner: repo.owner.login, repo: repo.name };
    const [runs, workflows] = await Promise.all([
      coverage.run("Workflow runs", repo.full_name, () =>
        fetchAll(octokit.rest.actions.listWorkflowRunsForRepo, { ...target, created: `>=${since}` }, (d) => d.workflow_runs)
      ),
      coverage.run("Scheduled workflows", repo.full_name, () =>
        fetchAll(octokit.rest.actions.listRepoWorkflows, target, (d) => d.workflows)
      ),
    ]);

    const failed = stillFailing(runs ?? []).map((run) => ({
      repo: repo.full_name,
      workflow: run.name,
      branch: run.head_branch,
      isDefaultBranch: run.head_branch === repo.default_branch,
      message: run.head_commit?.message?.split("\n")[0] || "No commit message",
      url: run.html_url,
      created: run.created_at,
      conclusion: run.conclusion,
      path: run.path?.split("@")[0],
    }));

    const switchedOff = (workflows ?? [])
      .filter((w) => w.state === "disabled_inactivity")
      .map((w) => ({
        repo: repo.full_name,
        workflow: w.name,
        branch: repo.default_branch,
        isDefaultBranch: true,
        message: "GitHub switched this schedule off after 60 days without repo activity",
        url: `https://github.com/${repo.full_name}/actions/workflows/${w.path?.split("/").pop() ?? ""}`,
        created: w.updated_at,
        conclusion: "switched off",
      }));

    return [...failed, ...switchedOff];
  }, REPO_CONCURRENCY);

  const failures = perRepo.flat().sort(
    (a, b) =>
      (a.conclusion === "switched off") - (b.conclusion === "switched off") ||
      b.isDefaultBranch - a.isDefaultBranch ||
      new Date(b.created) - new Date(a.created)
  );

  const report = coverage.report();
  return finishScan({
    category: "Failed CI/Build Issues",
    emoji: "🔴",
    found: failures,
    maxItems: getMaxItems(),
    coverage: report,
    line: (f) =>
      f.conclusion === "switched off"
        ? `• **${f.repo}** — \`${f.workflow}\`: ${f.message} ([link](${f.url}))`
        : `• **${f.repo}** — \`${f.workflow}\` failed on \`${f.branch}\`: ${f.message} ([link](${f.url}))`,
    empty: emptyMessage(report, `No builds left failing in the last ${windowHours} hours ✅`),
  });
}
