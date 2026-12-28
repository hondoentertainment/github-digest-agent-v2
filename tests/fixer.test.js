import { describe, it, expect, vi, beforeEach } from "vitest";

const { rest, createCompletion } = vi.hoisted(() => ({
  createCompletion: vi.fn(),
  rest: {
    repos: { get: vi.fn(), getContent: vi.fn() },
    git: Object.fromEntries(["getRef", "getCommit", "createBlob", "createTree", "createCommit", "createRef", "deleteRef"].map((k) => [k, vi.fn()])),
    pulls: { create: vi.fn() },
  },
}));
vi.mock("../src/utils/github.js", () => ({ octokit: { rest } }));
vi.mock("../src/services/aiProvider.js", () => ({ createCompletion }));
import { generateFixSuggestion, createFixPR } from "../src/services/fixer.js";

const original = JSON.stringify({ name: "x", dependencies: { parser: "1.0.0" } }, null, 2);
const reply = (path, content) =>
  createCompletion.mockResolvedValue(JSON.stringify({ summary: "s", steps: ["a"], confidence: "high", canAutoPR: true, suggestedBranch: "fix/p", fileChanges: [{ path, content }] }));
const item = { repo: "o/r", manifestPath: "package-lock.json" };

beforeEach(() => {
  vi.resetAllMocks();
  rest.repos.getContent.mockResolvedValue({ data: { type: "file", size: 60, content: Buffer.from(original).toString("base64") } });
});

describe("generateFixSuggestion", () => {
  it("shows the AI the real manifest and accepts an edit to it", async () => {
    reply("package.json", original.replace("1.0.0", "2.0.1"));
    const s = await generateFixSuggestion(item, "security");
    expect(createCompletion.mock.calls[0][0].prompt).toContain('"parser": "1.0.0"');
    expect(s.canAutoPR).toBe(true);
    expect(s.fileChanges).toHaveLength(1);
  });

  it.each([
    ["another file", "src/index.js", original + " "],
    ["a gutted file", "package.json", "{}"],
  ])("rejects %s", async (_label, path, content) => {
    reply(path, content);
    const s = await generateFixSuggestion(item, "security");
    expect(s.fileChanges).toEqual([]);
    expect(s.canAutoPR).toBe(false);
  });
});

describe("createFixPR", () => {
  const pr = { owner: "o", repo: "r", title: "t", branch: "fix/p", files: [{ path: "package.json", content: "{}" }] };
  beforeEach(() => {
    rest.repos.get.mockResolvedValue({ data: { default_branch: "master" } });
    rest.git.getRef.mockResolvedValue({ data: { object: { sha: "base" } } });
    rest.git.getCommit.mockResolvedValue({ data: { tree: { sha: "tree" } } });
    rest.git.createBlob.mockResolvedValue({ data: { sha: "blob" } });
    rest.git.createTree.mockResolvedValue({ data: { sha: "tree2" } });
    rest.git.createCommit.mockResolvedValue({ data: { sha: "head" } });
    rest.git.deleteRef.mockResolvedValue({});
  });

  it("targets the repo's own default branch", async () => {
    rest.pulls.create.mockResolvedValue({ data: { html_url: "https://x", number: 7 } });
    expect(await createFixPR(pr)).toMatchObject({ prNumber: 7 });
    expect(rest.pulls.create.mock.calls[0][0].base).toBe("master");
  });

  it("creates nothing without file changes, and cleans up when the pull request fails", async () => {
    expect(await createFixPR({ ...pr, files: [] })).toMatchObject({ error: true, status: 400 });
    expect(rest.git.createRef).not.toHaveBeenCalled();
    rest.pulls.create.mockRejectedValue(new Error("nope"));
    expect(await createFixPR(pr)).toMatchObject({ error: true });
    expect(rest.git.deleteRef).toHaveBeenCalledWith({ owner: "o", repo: "r", ref: "heads/fix/p" });
  });
});
