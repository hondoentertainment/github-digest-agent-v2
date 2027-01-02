/**
 * The fix plan: findings from every repo, grouped by what fixes them, so one
 * decision can clear many findings. Every finding belongs to at most one step.
 * This file is also bundled into the dashboard, so it must not import Node code.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const UNUSED_DAYS = 365;
const TIER = { critical: 0, high: 1, medium: 2, warning: 2, unknown: 2, low: 3 };
const TIER_SEVERITY = ["critical", "high", "medium", "low"];
const UPDATE_BOTS = new Set(["dependabot[bot]", "renovate[bot]"]);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Names come from GitHub. Keep them on one line, since they end up in task text. */
const clean = (value) => String(value ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029`]+/g, " ").trim().slice(0, 160);

function compareVersions(a, b) {
  const parts = (v) => String(v).replace(/^v/, "").split(/[.+-]/).map((p) => parseInt(p, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  }
  return 0;
}

const KINDS = {
  secret: {
    category: "security",
    title: (s) => `Revoke ${s.clears === 1 ? "the exposed" : `${s.clears} exposed`} ${s.subject}`,
    advice: "Revoke each credential first, then remove it from the code. Deleting it from the code alone leaves it in the git history.",
  },
  update: {
    category: "security",
    title: (s) => `Update ${s.subject} in ${plural(s.repos.length, "repo")}`,
    advice: "Move to the version shown or later, then run the repo's tests.",
  },
  "no-fix": {
    category: "security",
    title: (s) => `Replace ${s.subject} or accept the risk in ${plural(s.repos.length, "repo")}`,
    advice: "No fixed version has been published. Replace the package, or dismiss the alert on GitHub with a reason.",
  },
  code: {
    category: "security",
    title: (s) => `Fix "${s.subject}" in ${plural(s.repos.length, "repo")}`,
    advice: "The same code scanning rule flags each of these.",
  },
  build: {
    category: "builds",
    title: (s) => `Get ${s.subject} building again`,
    advice: "Open the failed run and start from the first error.",
  },
  schedule: {
    category: "builds",
    title: (s) => `Restart or remove ${plural(s.clears, "stopped schedule")}`,
    advice: "GitHub switched these off after 60 days without repo activity. Choose Enable workflow, or delete the schedule.",
  },
  pat: {
    category: "tokens",
    title: () => "Replace the token this digest uses",
    advice: "Create a new token before this one expires, or the digest stops.",
  },
  keys: {
    category: "tokens",
    title: (s) => `Remove ${plural(s.clears, "unused deploy key")}`,
    advice: "Nothing has used these for at least 180 days. Delete each one you do not recognise.",
  },
  hooks: {
    category: "tokens",
    title: (s) => `Repair or delete ${plural(s.clears, "failing webhook")}`,
    advice: "The receiving address is returning errors.",
  },
  prs: {
    category: "prs",
    title: (s) => `Review ${plural(s.clears, "automatic update pull request")}`,
    advice: "Merge the ones whose checks pass, and close the rest.",
  },
  branches: {
    category: "branches",
    title: (s) => `Delete ${plural(s.clears, "stale branch", "stale branches")}`,
    advice: "Check for unmerged work first. Protected branches are left out.",
  },
};

/** Which step a finding belongs to, or null when it needs its own decision. */
function classify(category, item) {
  if (category === "security") {
    const tier = TIER[item.severity] ?? 2;
    const subject = clean(item.package) || "unknown";
    if (item.type === "secret-scanning") return { kind: "secret", key: subject, subject, tier: 0 };
    if (item.type === "code-scanning") return { kind: "code", key: subject, subject: clean(item.title), tier };
    return { kind: item.fixedIn ? "update" : "no-fix", key: `${item.ecosystem ?? ""}/${subject}`, subject, tier };
  }
  if (category === "builds") {
    if (item.conclusion === "switched off") return { kind: "schedule", key: "", tier: 2 };
    // A failing feature branch is work in progress, not upkeep.
    return item.isDefaultBranch ? { kind: "build", key: item.repo, subject: clean(item.repo), tier: 1 } : null;
  }
  if (category === "tokens") {
    if (item.type === "pat-expiration") return { kind: "pat", key: "", tier: item.severity === "critical" ? 0 : 1 };
    if (item.type === "deploy-key") return { kind: "keys", key: "", tier: item.severity === "low" ? 3 : 2 };
    return item.type === "webhook-failure" ? { kind: "hooks", key: "", tier: 2 } : null;
  }
  if (category === "prs") return UPDATE_BOTS.has(item.author) && !item.draft ? { kind: "prs", key: "", tier: 3 } : null;
  if (category === "branches") return item.protected ? null : { kind: "branches", key: "", tier: 3 };
  return null;
}

const updatedPackage = (title) => /\b(?:bump|update(?: dependency)?) (\S+) (?:from|to) /i.exec(title ?? "")?.[1] ?? null;

/** Recompute everything that depends on which repos are in the step. */
function finishStep(step) {
  const repos = [...step.repos].sort((a, b) => a.tier - b.tier || b.count - a.count || a.repo.localeCompare(b.repo));
  const tier = Math.min(...repos.map((r) => r.tier));
  const done = { ...step, repos, tier, severity: TIER_SEVERITY[tier], clears: repos.reduce((n, r) => n + r.count, 0) };
  return { ...done, title: KINDS[step.kind].title(done), advice: KINDS[step.kind].advice };
}

/** Most severe first; within a severity, the step that clears the most. */
const orderSteps = (steps) =>
  steps.map(finishStep).sort((a, b) => a.tier - b.tier || b.clears - a.clears || a.id.localeCompare(b.id));

const totals = (plan) => ({
  ...plan,
  grouped: plan.steps.reduce((n, s) => n + s.clears, 0),
  other: plan.otherRepos.reduce((n, r) => n + r.count, 0),
});

/**
 * @param {Record<string, object[]>} found every finding by category, before any display cap
 * @param {object[]} repos the repos that were scanned
 * @param {object} rules scan settings, kept so that two plans are only compared on equal terms
 */
export function buildFixPlan(found, repos, rules = {}, now = Date.now()) {
  const steps = new Map();
  const other = new Map();
  const perRepo = new Map();
  const bump = (map, repo) => map.set(repo, (map.get(repo) ?? 0) + 1);

  const add = (at, item) => {
    const id = `${at.kind}:${at.key}`;
    if (!steps.has(id)) steps.set(id, { id, kind: at.kind, subject: at.subject ?? "", rows: new Map() });
    const { rows } = steps.get(id);
    if (!rows.has(item.repo)) rows.set(item.repo, { repo: item.repo, count: 0, tier: at.tier, url: item.url });
    const row = rows.get(item.repo);
    row.count++;
    row.tier = Math.min(row.tier, at.tier);
    return row;
  };

  const botPrs = [];
  for (const [category, items] of Object.entries(found)) {
    for (const item of items) {
      bump(perRepo, item.repo);
      const at = classify(category, item);
      if (!at) {
        bump(other, item.repo);
      } else if (at.kind === "prs") {
        botPrs.push([at, item]);
      } else {
        const row = add(at, item);
        if (at.kind === "update" && (!row.to || compareVersions(item.fixedIn, row.to) > 0)) row.to = clean(item.fixedIn);
        if (item.manifestPath) row.paths = [...new Set([...(row.paths ?? []), clean(item.manifestPath)])];
      }
    }
  }

  // An update that already has a pull request belongs with the alerts it would clear.
  for (const [at, item] of botPrs) {
    const name = updatedPackage(item.title);
    const row = name && [...steps.values()]
      .filter((s) => s.kind === "update" && s.subject.toLowerCase() === name.toLowerCase())
      .map((s) => s.rows.get(item.repo))
      .find(Boolean);
    if (row) {
      row.count++;
      row.pr = { number: item.number, url: item.url };
    } else {
      add(at, item);
    }
  }

  const unused = repos
    .filter((r) => now - new Date(r.pushed_at ?? NaN).getTime() > UNUSED_DAYS * DAY_MS && r.permissions?.admin !== false)
    .map((r) => ({
      id: `unused:${r.full_name}`,
      repo: r.full_name,
      url: r.html_url,
      lastPush: r.pushed_at,
      count: perRepo.get(r.full_name) ?? 0,
    }))
    .sort((a, b) => b.count - a.count || new Date(a.lastPush) - new Date(b.lastPush));

  return totals({
    steps: orderSteps([...steps.values()].map(({ rows, ...s }) => ({ ...s, repos: [...rows.values()] }))),
    otherRepos: [...other].map(([repo, count]) => ({ repo, count })),
    unused,
    scanned: repos.map((r) => r.full_name),
    rules: { severityThreshold: rules.severityThreshold, staleBranchDays: rules.staleBranchDays },
  });
}

/** The same plan for only some repos. Progress is dropped, because it describes all of them. */
export function filterPlan(plan, keepRepo) {
  if (!plan) return plan;
  const { progress: _progress, ...rest } = plan;
  return totals({
    ...rest,
    steps: orderSteps(
      plan.steps
        .map((s) => ({ ...s, repos: s.repos.filter((r) => keepRepo(r.repo)) }))
        .filter((s) => s.repos.length)
    ),
    otherRepos: plan.otherRepos.filter((r) => keepRepo(r.repo)),
    unused: plan.unused.filter((r) => keepRepo(r.repo)),
    scanned: plan.scanned.filter(keepRepo),
  });
}

// A failed build also drops off when it leaves the time window, so its absence proves nothing.
const NOT_COMPARABLE = new Set(["build", "prs"]);

/**
 * What was cleared since an earlier scan. Counts only what both scans really
 * checked: a repo that could not be read, or left the account, is not progress.
 * Returns null when the two scans cannot be compared.
 */
export function planProgress(scan, previous) {
  const [now, before] = [scan?.plan, previous?.plan];
  if (!now || !before) return null;
  if (JSON.stringify(now.rules) !== JSON.stringify(before.rules)) return null;

  const scanned = new Set(now.scanned);
  const unreadable = (category) => new Set((scan[category]?.coverage?.gaps ?? []).flatMap((g) => g.repos));
  const current = new Map(now.steps.map((s) => [s.id, s]));
  let cleared = 0;
  const finished = [];

  for (const step of before.steps) {
    const { category } = KINDS[step.kind];
    if (NOT_COMPARABLE.has(step.kind) || !scan[category]?.coverage) continue;
    const gaps = unreadable(category);
    const left = new Map((current.get(step.id)?.repos ?? []).map((r) => [r.repo, r.count]));
    // Account-level findings have no repo to look up.
    const known = step.repos.filter((r) => !gaps.has(r.repo) && (scanned.has(r.repo) || !r.repo.includes("/")));
    cleared += known.reduce((n, r) => n + Math.max(0, r.count - (left.get(r.repo) ?? 0)), 0);
    if (!left.size && known.length === step.repos.length) finished.push(step.title);
  }
  return { since: previous.meta.lastRun, cleared, finished };
}

/** Skipping a step hides it until it becomes more severe than it was. */
export function isSkipped(entry, skips) {
  const skip = Object.hasOwn(skips ?? {}, entry.id) ? skips[entry.id] : null;
  return Boolean(skip) && (entry.tier ?? 3) >= (skip.tier ?? 0);
}

export function openSteps(plan, skips) {
  return (plan?.steps ?? []).filter((s) => !isSkipped(s, skips));
}

/** "33 steps would clear 239 of 470 findings." */
export function planHeadline(steps, plan) {
  if (!steps.length) return null;
  const clears = steps.reduce((n, s) => n + s.clears, 0);
  return `${plural(steps.length, "step")} would clear ${clears} of ${plural(plan.grouped + plan.other, "finding")}.`;
}

const CHANGES_CODE = new Set(["secret", "update", "no-fix", "code", "build"]);

/** A step written out as a task, to paste into an issue or a coding assistant. */
export function stepTask(step) {
  const lines = step.repos.map((r) => {
    const notes = [
      r.to && `version ${r.to} or later`,
      r.paths?.length && `in ${r.paths.join(", ")}`,
      r.pr && `pull request #${r.pr.number} is already open`,
      plural(r.count, "finding"),
    ].filter(Boolean);
    return `- ${clean(r.repo)}: ${notes.join("; ")}\n  ${r.pr?.url ?? r.url ?? ""}`.trimEnd();
  });
  const rule = CHANGES_CODE.has(step.kind) ? "\n\nOpen one pull request per repo, and do not merge without a review." : "";
  return `${step.title}\n\n${step.advice}\n\nRepos:\n${lines.join("\n")}${rule}\n`;
}
