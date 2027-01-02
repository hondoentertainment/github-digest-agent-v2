import { isSkipped, openSteps, planHeadline } from "./fixPlan.js";
import { CATEGORY_KEYS, isRecent, itemTitle, rankPriorities } from "./priorities.js";

const ITEMS_PER_SECTION = 6;
const STEPS_SHOWN = 5;
const REPOS_PER_STEP = 4;
const SEVERITY_COLORS = { critical: "#b42318", high: "#b54708", medium: "#854a0e", warning: "#854a0e", low: "#475467" };

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Everything in a scan comes from GitHub, so only link to web addresses. */
const link = (url, label) =>
  /^https:\/\//.test(url ?? "")
    ? `<a href="${escapeHtml(url)}" style="color:#0969da;text-decoration:none;">${escapeHtml(label)}</a>`
    : escapeHtml(label);

const repoLabel = (repo) => escapeHtml(repo === "ACCOUNT-LEVEL" ? "Your account" : repo);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function sectionsOf(scan) {
  const plugins = scan.meta?.plugins ?? [];
  return [...CATEGORY_KEYS, ...plugins].map((key) => [key, scan[key]]).filter(([, cat]) => cat);
}

function countNew(scan) {
  return sectionsOf(scan).reduce((sum, [, cat]) => sum + (cat.items ?? []).filter((i) => isRecent(i)).length, 0);
}

export function digestSubject(scan) {
  const critical = (scan.security?.items ?? []).filter((i) => i.severity === "critical").length;
  const parts = [];
  if (critical) parts.push(`${critical} critical`);
  const failing = (scan.builds?.items ?? []).filter((i) => i.conclusion !== "switched off").length;
  if (failing) parts.push(plural(failing, "failing build"));
  const fresh = countNew(scan);
  if (fresh) parts.push(`${fresh} new`);
  return `GitHub digest: ${parts.length ? parts.join(", ") : "nothing urgent"}`;
}

function renderItem(category, item) {
  const severity = item.severity && SEVERITY_COLORS[item.severity]
    ? `<span style="color:${SEVERITY_COLORS[item.severity]};font-weight:600;">${escapeHtml(item.severity)}</span> · `
    : "";
  const fresh = isRecent(item) ? `<strong style="color:#1a7f37;">New</strong> · ` : "";
  return `<li style="margin:0 0 10px;">${link(item.url, itemTitle(category, item))}
    <div style="font-size:13px;color:#59636e;">${fresh}${severity}${repoLabel(item.repo)}</div></li>`;
}

function renderSection([key, cat], insights) {
  if (!cat.count) return "";
  // New findings first; within each group the scanner's own order is kept.
  const items = [...cat.items].sort((a, b) => isRecent(b) - isRecent(a));
  const shown = items.slice(0, ITEMS_PER_SECTION);
  const more = cat.count - shown.length;
  const insight = insights?.[key] ? `<p style="margin:0 0 10px;font-size:14px;color:#59636e;">${escapeHtml(insights[key])}</p>` : "";
  return `<h2 style="margin:28px 0 10px;font-size:16px;">${escapeHtml(cat.category)} (${cat.count})</h2>${insight}
    <ul style="margin:0;padding:0 0 0 18px;font-size:14px;">${shown.map((i) => renderItem(key, i)).join("")}</ul>
    ${more > 0 ? `<p style="margin:0;font-size:13px;color:#59636e;">and ${more} more</p>` : ""}`;
}

function renderCoverage(scan) {
  const lines = sectionsOf(scan).flatMap(([, cat]) => {
    const gaps = (cat.coverage?.gaps ?? []).map((g) => {
      const names = g.repos.filter((r) => r !== "ACCOUNT-LEVEL");
      const sample = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
      return `${g.check}: ${plural(g.repos.length, "repo")} not checked, ${g.reason}${sample ? ` (${sample})` : ""}`;
    });
    const off = (cat.coverage?.checks ?? [])
      .filter((c) => c.off > 0)
      .map((c) => `${c.label}: switched off on ${plural(c.off, "repo")}`);
    return [...gaps, ...off];
  });
  if (!lines.length) return "";
  return `<h2 style="margin:28px 0 10px;font-size:16px;">What this digest could not see</h2>
    <ul style="margin:0;padding:0 0 0 18px;font-size:13px;color:#59636e;">${lines.map((l) => `<li style="margin:0 0 6px;">${escapeHtml(l)}</li>`).join("")}</ul>`;
}

const muted = (html) => `<div style="font-size:13px;color:#59636e;">${html}</div>`;

function renderStep(step) {
  const shown = step.repos.slice(0, REPOS_PER_STEP).map((r) =>
    `${link(r.pr?.url ?? r.url, r.repo === "ACCOUNT-LEVEL" ? "Your account" : r.repo)}${r.to ? ` to ${escapeHtml(r.to)}` : ""}${r.pr ? " (pull request open)" : ""}`
  );
  const more = step.repos.length - shown.length;
  return `<li style="margin:0 0 14px;"><strong>${escapeHtml(step.title)}</strong>
    ${muted(`<span style="color:${SEVERITY_COLORS[step.severity]};font-weight:600;">${step.severity}</span> · clears ${plural(step.clears, "finding")}. ${escapeHtml(step.advice)}`)}
    ${muted(`${shown.join(", ")}${more > 0 ? ` and ${plural(more, "more repo")}` : ""}`)}</li>`;
}

function renderPlan(plan, skips) {
  const steps = openSteps(plan, skips);
  const { progress } = plan;
  const unused = plan.unused.filter((u) => !isSkipped(u, skips));
  const since = progress && new Date(progress.since).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  return [
    steps.length &&
      `<h2 style="margin:28px 0 4px;font-size:16px;">Fix plan</h2>
  <p style="margin:0 0 12px;font-size:14px;">${planHeadline(steps, plan)} Most urgent first.</p>
  <ol style="margin:0;padding:0 0 0 20px;font-size:14px;">${steps.slice(0, STEPS_SHOWN).map(renderStep).join("")}</ol>
  ${steps.length > STEPS_SHOWN ? muted(`${plural(steps.length - STEPS_SHOWN, "more step")} in the dashboard.`) : ""}`,
    progress?.cleared > 0 &&
      `<p style="margin:16px 0 0;font-size:14px;color:#1a7f37;">${plural(progress.cleared, "finding")} cleared since ${since}.${progress.finished.length ? ` Finished: ${escapeHtml(progress.finished.slice(0, 3).join("; "))}.` : ""}</p>`,
    unused.length &&
      `<p style="margin:16px 0 0;font-size:14px;">${plural(unused.length, "repo")} had no push in over a year, with ${plural(unused.reduce((n, u) => n + u.count, 0), "finding")} between them. Archiving the ones you are done with takes them off this list: ${unused.slice(0, 3).map((u) => link(u.url, u.repo)).join(", ")}${unused.length > 3 ? ` and ${unused.length - 3} more` : ""}.</p>`,
  ].filter(Boolean).join("");
}

/**
 * The digest email. The layout and every finding come from the scan itself; the
 * summary only adds prose, and all of it is escaped.
 */
export function renderDigestEmail(scan, summary, skips = {}) {
  const date = new Date(scan.meta.lastRun).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const sections = sectionsOf(scan);
  const clear = sections.filter(([, cat]) => !cat.count).map(([, cat]) => cat.summary);
  const plan = scan.plan ? renderPlan(scan.plan, skips) : "";
  const top = plan ? [] : rankPriorities(scan, 5);
  const notice = scan.meta.scheduleNotice
    ? `<p style="margin:0 0 20px;padding:12px 14px;border:1px solid #d4a72c;border-radius:6px;font-size:14px;">${escapeHtml(scan.meta.scheduleNotice)}</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>GitHub digest</title></head>
<body style="margin:0;background:#ffffff;color:#1f2328;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.5;">
<div style="max-width:640px;margin:0 auto;padding:24px 20px;">
  <h1 style="margin:0;font-size:22px;">GitHub digest</h1>
  <p style="margin:4px 0 24px;font-size:14px;color:#59636e;">${escapeHtml(date)} · ${plural(scan.meta.reposScanned, "repo")} · ${plural(scan.meta.totalItems, "finding")}, ${countNew(scan)} from the last 24 hours</p>
  ${notice}
  <p style="margin:0;font-size:16px;">${escapeHtml(summary.topOfMind)}</p>
  ${summary.source === "ai" && summary.actions.length ? `<ul style="margin:12px 0 0;padding:0 0 0 18px;font-size:14px;">${summary.actions.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>` : ""}
  ${plan}
  ${top.length ? `<h2 style="margin:28px 0 10px;font-size:16px;">Do first</h2>
  <ol style="margin:0;padding:0 0 0 20px;font-size:14px;">${top.map((p) => `<li style="margin:0 0 10px;">${link(p.url, p.title)}<div style="font-size:13px;color:#59636e;">${repoLabel(p.repo)}. ${escapeHtml(p.advice)}.</div></li>`).join("")}</ol>` : ""}
  ${sections.map((s) => renderSection(s, summary.categoryInsights)).join("")}
  ${clear.length ? `<h2 style="margin:28px 0 10px;font-size:16px;">Nothing to report</h2>
  <ul style="margin:0;padding:0 0 0 18px;font-size:13px;color:#59636e;">${clear.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>` : ""}
  ${renderCoverage(scan)}
  <p style="margin:32px 0 0;font-size:12px;color:#59636e;">${summary.source === "ai" ? "Summary written by AI from the findings below it. " : summary.aiError ? "The AI summary failed, so fixed rules wrote the summary. " : ""}Sent by GitHub Digest Agent.</p>
</div>
</body>
</html>`;
}
