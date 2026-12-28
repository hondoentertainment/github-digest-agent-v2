import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import os from "os";
import path from "path";

async function load(env) {
  vi.resetModules();
  vi.unstubAllEnvs();
  const base = { DASHBOARD_PASSWORD: "", VERCEL: "", HOST: "", DATA_DIR: path.join(os.tmpdir(), `digest-test-${process.pid}`) };
  for (const [k, v] of Object.entries({ ...base, ...env })) vi.stubEnv(k, v);
  return (await import("../src/server.js")).default;
}

describe("access without a password", () => {
  beforeEach(() => vi.unstubAllEnvs());

  it("refuses everything on a hosted copy", async () => {
    const app = await load({ VERCEL: "1" });
    for (const url of ["/api/scan", "/api/config/ai", "/api/export/json"]) {
      expect((await request(app).get(url)).status, url).toBe(503);
    }
    expect((await request(app).delete("/api/branches/a/b/c")).status).toBe(503);
    expect((await request(app).get("/api/auth")).body).toMatchObject({ locked: true });
  });

  it("refuses when listening beyond this machine", async () => {
    const app = await load({ HOST: "0.0.0.0" });
    expect((await request(app).get("/api/scan")).status).toBe(503);
  });

  it("works on this machine, but not for other websites", async () => {
    const app = await load({});
    expect((await request(app).get("/api/scan")).status).toBe(200);
    expect((await request(app).post("/api/scan").set("Origin", "https://evil.example")).status).toBe(403);
    expect((await request(app).get("/api/scan").set("Host", "evil.example")).status).toBe(403);
  });

  it("opens a hosted copy once a password is set", async () => {
    const app = await load({ VERCEL: "1", DASHBOARD_PASSWORD: "hunter22" });
    expect((await request(app).get("/api/scan")).status).toBe(401);
    expect((await request(app).get("/api/scan").set("X-Api-Key", "hunter22")).status).toBe(200);
    expect((await request(app).post("/api/login").send({ password: "wrong" })).status).toBe(401);
    const { body } = await request(app).post("/api/login").send({ password: "hunter22" });
    expect((await request(app).get("/api/scan").set("Authorization", `Bearer ${body.token}`)).status).toBe(200);
  });
});

describe("rateLimit", () => {
  it("counts each limiter separately", async () => {
    const { rateLimit } = await vi.importActual("../src/middleware/rateLimit.js");
    const hit = (limiter) => {
      const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
      const next = vi.fn();
      limiter({ ip: "1.1.1.1" }, res, next);
      return next.mock.calls.length === 1;
    };
    const writes = rateLimit({ max: 100 });
    const login = rateLimit({ max: 1 });
    for (let i = 0; i < 5; i++) hit(writes);
    expect(hit(login)).toBe(true);
    expect(hit(login)).toBe(false);
  });
});
