import { vi, describe, it, expect, beforeEach, afterAll } from "vitest";
import fs from "fs";
import path from "path";

const { dir, files, repo, rest } = vi.hoisted(() => {
  const files = new Map();
  const repo = { private: true, conflictOnce: false };
  let sha = 0;
  const notFound = () => Object.assign(new Error("Not Found"), { status: 404 });
  const rest = {
    repos: {
      get: async () => ({ data: { private: repo.private } }),
      getContent: async ({ path, mediaType }) => {
        const f = files.get(path);
        if (!f) throw notFound();
        return { data: mediaType ? f.body : { sha: f.sha } };
      },
      createOrUpdateFileContents: async ({ path, sha: given, content }) => {
        if (repo.conflictOnce) {
          repo.conflictOnce = false;
          throw Object.assign(new Error("conflict"), { status: 409 });
        }
        if (files.get(path)?.sha !== given) throw Object.assign(new Error("conflict"), { status: 409 });
        files.set(path, { sha: `s${++sha}`, body: Buffer.from(content, "base64").toString("utf8") });
      },
    },
  };
  return { dir: `${process.env.TMPDIR || "/tmp"}/digest-memory-${process.pid}-${Date.now()}`, files, repo, rest };
});
vi.mock("../src/utils/github.js", () => ({ octokit: { rest } }));

process.env.DATA_DIR = path.resolve(dir);
const load = async () => {
  vi.resetModules();
  return { ...(await import("../src/services/sharedMemory.js")), ...(await import("../src/utils/storage.js")), ...(await import("../src/utils/planSkips.js")) };
};
const scan = (day, count = 1) => ({
  meta: { lastRun: `2027-01-0${day}T07:00:00Z`, reposScanned: 2, totalItems: count, elapsed: "1s" },
  security: { category: "Security", count, items: [{ repo: "a/1", title: "x" }] },
});
const wipeDisk = () => fs.rmSync(dir, { recursive: true, force: true });

describe("shared memory in a private repo", () => {
  beforeEach(() => {
    files.clear();
    repo.private = true;
    process.env.STATE_REPO = "me/memory";
    wipeDisk();
  });
  afterAll(() => {
    delete process.env.STATE_REPO;
    delete process.env.DATA_DIR;
    wipeDisk();
  });

  it("brings scans and skipped steps back after the disk is lost", async () => {
    const first = await load();
    await first.recordScan(scan(1, 5));
    await first.recordScan(scan(2, 3));
    await first.setSkip({ id: "update:npm/ws", tier: 3, skipped: true });

    wipeDisk();
    const second = await load();
    expect(second.getLatestScan()).toBeNull();
    expect(await second.pullMemory()).toBe(true);
    expect(second.getLatestScan().security.items).toHaveLength(1);
    expect(second.getHistory().map((h) => h.totalItems)).toEqual([3, 5]);
    expect(second.getPreviousScan()).toMatchObject({ meta: { countsOnly: true }, security: { count: 5, items: [] } });
    expect(Object.keys(second.getSkips())).toEqual(["update:npm/ws"]);
  });

  it("refuses a public repo, keeps the scan locally and says why", async () => {
    repo.private = false;
    const m = await load();
    await m.recordScan(scan(1));
    expect(files.size).toBe(0);
    expect(m.getLatestScan()).not.toBeNull();
    expect(m.getMemoryProblem()).toContain("STATE_REPO is public");
    await expect(m.setSkip({ id: "x", tier: 0, skipped: true })).rejects.toThrow("Not saved");
    expect(m.getSkips()).toEqual({});
  });

  it("retries when someone else wrote first", async () => {
    const m = await load();
    repo.conflictOnce = true;
    await m.recordScan(scan(1));
    expect(m.getMemoryProblem()).toBeNull();
    expect(JSON.parse(files.get("state.json").body).latest.meta.lastRun).toBe("2027-01-01T07:00:00Z");
  });

  it("stays on disk only when no repo is set", async () => {
    delete process.env.STATE_REPO;
    const m = await load();
    await m.recordScan(scan(1));
    await m.setSkip({ id: "x", tier: 0, skipped: true });
    expect(files.size).toBe(0);
    expect(m.getSkips()).toHaveProperty("x");
  });
});
