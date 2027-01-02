import { describe, it, expect } from "vitest";
import fs from "fs";
import { buildFixPlan } from "../src/services/fixPlan.js";
import { JSDOM } from "jsdom";

const read = (name) => fs.readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const empty = (category, over = {}) => ({ category, emoji: "", count: 0, items: [], summary: `${category}: nothing found`, ...over });

/** Runs the shipped page and script, as a browser would. */
async function open(routes) {
  const dom = new JSDOM(read("index.html").replace(/<link[^>]*>/g, ""), { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
  dom.window.fetch = async (url) => {
    const body = routes[url.split("?")[0]] ?? { status: "error" };
    return { ok: body.status !== "error", status: 200, json: async () => body };
  };
  dom.window.eval(read("app.js"));
  const page = dom.window.document;
  const until = async (check) => {
    for (let i = 0; i < 100; i++) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`Never appeared. Page shows: ${page.body.textContent.slice(0, 300)}`);
  };
  return { dom, page, until };
}

describe("dashboard page", () => {
  it("loads no scripts from other sites", () => {
    const sources = [...read("index.html").matchAll(/<script[^>]*>/g)].map((m) => m[0]);
    expect(sources).toEqual(['<script src="/app.js" defer>']);
  });

  it("shows findings, and names what could not be checked", async () => {
    const security = empty("Security", {
      count: 1,
      items: [{ repo: "a/b", title: "Exposed Stripe key", severity: "critical", type: "secret-scanning", url: "https://github.com/a/b" }],
      coverage: { reposTotal: 2, reposChecked: 1, checks: [], gaps: [{ check: "Dependabot alerts", reason: "token is not allowed to read this", repos: ["a/c"] }] },
    });
    const { dom, page, until } = await open({
      "/api/auth": { enabled: false },
      "/api/scan": {
        status: "ok",
        data: {
          meta: { reposScanned: 2, totalItems: 1, elapsed: "1s", lastRun: new Date().toISOString() },
          security, builds: empty("Builds"), prs: empty("PRs"), tokens: empty("Tokens"), issues: empty("Issues"), branches: empty("Branches"),
        },
      },
    });
    await until(() => page.querySelector('a[href="https://github.com/a/b"]'));
    page.getElementById("tab-security").dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    await until(() => page.body.textContent.includes("Dependabot alerts: 1 repo not checked"));
    dom.window.close();
  });

  it("shows the fix plan and skips a step", async () => {
    const plan = buildFixPlan(
      { security: ["a/1", "a/2"].map((repo) => ({ repo, type: "dependabot", severity: "high", package: "ws", fixedIn: "8.1.0", url: `https://github.com/${repo}` })) },
      []
    );
    const cats = Object.fromEntries(["builds", "prs", "security", "tokens", "issues", "branches"].map((k) => [k, empty(k)]));
    const { dom, page, until } = await open({
      "/api/auth": { enabled: false },
      "/api/me": { status: "ok", data: { role: "admin" } },
      "/api/scan": { status: "ok", data: { meta: { reposScanned: 2, totalItems: 2, elapsed: "1s", lastRun: new Date().toISOString() }, ...cats, plan } },
      "/api/plan": { status: "ok", data: { skips: {}, storageProblem: null } },
      "/api/plan/skip": { status: "ok", data: { skips: { [plan.steps[0].id]: { tier: 1 } } } },
    });
    const click = (el) => el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    await until(() => page.getElementById("tab-plan"));
    click(page.getElementById("tab-plan"));
    await until(() => page.body.textContent.includes("Update ws in 2 repos"));
    const button = (text) => [...page.querySelectorAll("button")].find((b) => b.textContent === text);
    await until(() => button("Skip"));
    click(button("Skip"));
    await until(() => page.body.textContent.includes("Skipped steps (1)"));
    dom.window.close();
  });

  it("explains a locked server instead of showing an empty dashboard", async () => {
    const { dom, page, until } = await open({ "/api/auth": { locked: true, message: "Set DASHBOARD_PASSWORD" } });
    await until(() => page.body.textContent.includes("Set DASHBOARD_PASSWORD"));
    dom.window.close();
  });
});
