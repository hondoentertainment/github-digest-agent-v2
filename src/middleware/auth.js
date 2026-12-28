import dotenv from "dotenv";
import { verifySessionToken, signSessionToken as signJwt, getJwtSecret } from "../services/jwtTokens.js";
import { hasUsers } from "../utils/users.js";
import crypto from "crypto";

dotenv.config();

const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD;

export function isAuthEnabled() {
  return Boolean(DASHBOARD_PASSWORD?.trim()) || hasUsers();
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** The address the server listens on. Local-only unless HOST says otherwise. */
export function getListenHost() {
  return process.env.HOST?.trim() || "127.0.0.1";
}

/**
 * Without a password every caller is an admin who can read private repo data and
 * delete branches. That is only acceptable when nobody else can reach the server.
 */
export function isLocked() {
  if (isAuthEnabled()) return false;
  return Boolean(process.env.VERCEL) || !LOOPBACK.has(getListenHost());
}

export const LOCKED_MESSAGE =
  "This dashboard can be reached by other people and has no password. Set DASHBOARD_PASSWORD on the server and restart it.";

function hostnameOf(value) {
  try {
    return new URL(value.includes("://") ? value : `http://${value}`).host;
  } catch {
    return null;
  }
}

/**
 * Stops other websites from driving the dashboard through the visitor's browser.
 * @param {import("http").IncomingMessage} req
 */
export function isTrustedOrigin(req) {
  const host = hostnameOf(req.headers.host ?? "");
  const origin = req.headers.origin;
  if (origin && hostnameOf(origin) !== host) return false;
  // With no password, also refuse names that merely resolve to this machine (DNS rebinding).
  if (!isAuthEnabled() && host && !LOOPBACK.has(new URL(`http://${host}`).hostname)) return false;
  return true;
}

export function originGuard(req, res, next) {
  if (isLocked() || isTrustedOrigin(req)) return next();
  res.status(403).json({ status: "forbidden", message: "Cross-site requests are not allowed." });
}

/** @param {unknown} candidate */
export function isDashboardPassword(candidate) {
  if (!DASHBOARD_PASSWORD?.trim() || typeof candidate !== "string") return false;
  const digest = (v) => crypto.createHash("sha256").update(v).digest();
  return crypto.timingSafeEqual(digest(candidate), digest(DASHBOARD_PASSWORD));
}

/**
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
export function authMiddleware(req, res, next) {
  if (isLocked()) {
    return res.status(503).json({ status: "locked", message: LOCKED_MESSAGE });
  }

  if (!isAuthEnabled()) {
    req.auth = { sub: "anon", role: "admin", username: null };
    return next();
  }

  const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "")?.trim();
  const apiKey = typeof req.headers["x-api-key"] === "string" ? req.headers["x-api-key"].trim() : "";

  const tryToken = bearer || apiKey;
  if (tryToken) {
    const jwtPayload = verifySessionToken(tryToken);
    if (jwtPayload) {
      req.auth = {
        sub: jwtPayload.sub,
        role: jwtPayload.role,
        username: jwtPayload.username,
      };
      return next();
    }
  }

  if (isDashboardPassword(bearer) || isDashboardPassword(apiKey)) {
    req.auth = { sub: "env", role: "admin", username: null };
    return next();
  }

  res.status(401).json({ status: "unauthorized", message: "Invalid or missing credentials." });
}

export function signSessionToken(payload) {
  return signJwt(payload);
}

export { verifySessionToken, getJwtSecret };
