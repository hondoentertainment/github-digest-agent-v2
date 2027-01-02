import { vi, describe, it, expect, beforeEach } from "vitest";

const { mockCompletion, mockSendMail } = vi.hoisted(() => ({
  mockCompletion: vi.fn(),
  mockSendMail: vi.fn(),
}));

vi.mock("../src/services/aiProvider.js", () => ({
  createCompletion: mockCompletion,
  isProviderConfigured: vi.fn(() => true),
  getProviderName: vi.fn(() => "claude"),
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: vi.fn(() => ({ sendMail: mockSendMail })),
  },
}));

import { renderDigestEmail, digestSubject } from "../src/services/digestEmail.js";
import { buildFixPlan } from "../src/services/fixPlan.js";
import { rankPriorities } from "../src/services/priorities.js";
import { scheduleNotice } from "../src/services/scheduleNotice.js";
import { generateDashboardSummary } from "../src/services/dashboardSummary.js";
import { sendDigestEmail } from "../src/services/mailer.js";

// ── Digest email ─────────────────────────────────────────────────

const scan = (over = {}) => ({
  meta: { lastRun: "2026-12-28T07:00:00Z", reposScanned: 12, totalItems: 1, plugins: [] },
  security: { category: "Security", count: 0, items: [], summary: "No security alerts" },
  ...over,
});
const summary = { source: "rules", topOfMind: "Nothing urgent.", actions: [], categoryInsights: {} };

describe("renderDigestEmail", () => {
  it("escapes titles and summaries, and drops links that are not https", () => {
    const html = renderDigestEmail(
      scan({
        issues: {
          category: "Issues", count: 1, summary: "",
          items: [{ repo: "a/b", number: 1, title: "<img src=x onerror=alert(1)>", isBug: true, url: "javascript:alert(1)" }],
        },
      }),
      { ...summary, source: "ai", topOfMind: "<script>x</script>" }
    );
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("&lt;img src=x");
  });

  it("marks findings from the last day as new and says what was not checked", () => {
    const html = renderDigestEmail(
      scan({
        security: {
          category: "Security", count: 1, summary: "",
          items: [{ repo: "a/b", title: "RCE", severity: "critical", type: "dependabot", url: "https://x", created: new Date().toISOString() }],
          coverage: { reposTotal: 2, reposChecked: 1, checks: [], gaps: [{ check: "Dependabot alerts", reason: "token is not allowed to read this", repos: ["a/c"] }] },
        },
      }),
      summary
    );
    expect(html).toContain(">New</strong>");
    expect(html).toContain("What this digest could not see");
    expect(html).toContain("a/c");
  });

  it("leads with the fix plan, without skipped steps, and reports progress", () => {
    const alert = (repo, pkg) => ({ repo, type: "dependabot", severity: "high", package: pkg, fixedIn: "2.0.0", url: "https://x" });
    const plan = buildFixPlan({ security: [alert("a/1", "<b>ws</b>"), alert("a/2", "<b>ws</b>"), alert("a/1", "zod")] }, []);
    plan.progress = { since: "2026-12-27T07:00:00Z", cleared: 4, finished: [] };
    const html = renderDigestEmail(scan({ plan }), summary, { "update:/zod": { tier: 1 } });
    expect(html).toContain("Update &lt;b&gt;ws&lt;/b&gt; in 2 repos");
    expect(html).toContain("4 findings cleared since December 27");
    expect(html).not.toContain("Update zod");
  });

  it("puts the urgent facts in the subject", () => {
    expect(digestSubject(scan())).toBe("GitHub digest: nothing urgent");
    expect(digestSubject(scan({ security: { count: 1, items: [{ severity: "critical" }] } }))).toContain("1 critical");
  });
});

describe("rankPriorities", () => {
  it("puts a leaked secret above a critical alert, and failing default branches above bugs", () => {
    const order = rankPriorities({
      security: { items: [
        { repo: "a/1", type: "dependabot", severity: "critical", title: "RCE" },
        { repo: "a/2", type: "secret-scanning", severity: "critical", title: "Exposed key" },
      ] },
      issues: { items: [{ repo: "a/3", number: 1, title: "Bug", isBug: true }] },
      builds: { items: [{ repo: "a/4", workflow: "CI", branch: "main", isDefaultBranch: true, conclusion: "failure" }] },
    }).map((p) => p.repo);
    expect(order).toEqual(["a/2", "a/1", "a/4", "a/3"]);
  });
});

describe("scheduleNotice", () => {
  const now = Date.parse("2026-12-28T00:00:00Z");
  const env = { GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "me/digest" };
  const repo = (days, extra) => [{ full_name: "me/digest", pushed_at: new Date(now - days * 864e5).toISOString(), ...extra }];
  it("warns before GitHub's 60-day limit, only for public repos on Actions", () => {
    expect(scheduleNotice(repo(50), env, now)).toContain("in about 10 days");
    expect(scheduleNotice(repo(10), env, now)).toBeNull();
    expect(scheduleNotice(repo(50, { private: true }), env, now)).toBeNull();
    expect(scheduleNotice(repo(50), {}, now)).toBeNull();
  });
});

// ── Dashboard Summary ────────────────────────────────────────────

describe("generateDashboardSummary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns parsed JSON summary from AI", async () => {
    const summary = {
      topOfMind: "Fix failing builds immediately",
      actions: ["Review CI pipeline", "Update dependencies"],
      categoryInsights: { builds: "One build failing on main" },
    };
    mockCompletion.mockResolvedValue(JSON.stringify(summary));

    const scanData = {
      meta: { reposScanned: 5 },
      builds: { emoji: "🔴", category: "Builds", count: 1, summary: "1 failure" },
      prs: { emoji: "🔀", category: "PRs", count: 0, summary: "None" },
      security: { emoji: "🛡️", category: "Security", count: 0, summary: "None" },
      tokens: { emoji: "🔑", category: "Tokens", count: 0, summary: "None" },
      issues: { emoji: "🐛", category: "Issues", count: 0, summary: "None" },
      branches: { emoji: "🌿", category: "Branches", count: 0, summary: "None" },
    };

    const result = await generateDashboardSummary(scanData);
    expect(result.topOfMind).toBe("Fix failing builds immediately");
    expect(result.actions).toHaveLength(2);
    expect(result.categoryInsights.builds).toBeDefined();
  });

  it("handles malformed JSON from AI", async () => {
    mockCompletion.mockResolvedValue("This is not valid JSON");

    const scanData = {
      meta: { reposScanned: 3 },
      builds: { emoji: "🔴", category: "Builds", count: 0, summary: "OK" },
    };

    const result = await generateDashboardSummary(scanData);
    expect(result.topOfMind).toBeDefined();
    expect(result.actions).toBeDefined();
  });

  it("returns fallback when AI fails", async () => {
    mockCompletion.mockRejectedValue(new Error("Connection refused"));

    const scanData = {
      meta: { reposScanned: 5 },
      builds: { emoji: "🔴", category: "Builds", count: 0, summary: "None" },
    };

    const result = await generateDashboardSummary(scanData);
    expect(result.source).toBe("rules");
    expect(result.aiError).toBe("Connection refused");
    expect(result.topOfMind).toContain("Nothing urgent");
    expect(result.actions).toBeInstanceOf(Array);
    expect(result.categoryInsights).toBeDefined();
  });
});

// ── Mailer ───────────────────────────────────────────────────────

describe("sendDigestEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SMTP_HOST = "smtp.test.com";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "test@test.com";
    process.env.SMTP_PASS = "testpass";
    process.env.EMAIL_TO = "recipient@test.com";
    mockSendMail.mockResolvedValue({ messageId: "<test-123@test.com>" });
  });

  it("sends email and returns message info", async () => {
    const result = await sendDigestEmail("<div>Test digest</div>");
    expect(result.messageId).toBe("<test-123@test.com>");
    expect(mockSendMail).toHaveBeenCalledOnce();
  });

  it("uses the given subject", async () => {
    await sendDigestEmail("<div>Content</div>", "GitHub digest: 1 critical");
    const callArgs = mockSendMail.mock.calls[0][0];
    expect(callArgs.subject).toBe("GitHub digest: 1 critical");
    expect(callArgs.html).toContain("Content");
  });
});
