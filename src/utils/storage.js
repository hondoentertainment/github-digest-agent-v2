import fs from "fs";
import path from "path";
import { resolveDataDir } from "./dataDir.js";
import { atomicWriteJson } from "./atomicWrite.js";

const DATA_DIR = resolveDataDir();
const SCANS_DIR = path.join(DATA_DIR, "scans");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const MAX_HISTORY = parseInt(process.env.MAX_SCAN_HISTORY || "50", 10);

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SCANS_DIR)) fs.mkdirSync(SCANS_DIR, { recursive: true });
}

/**
 * @param {unknown} scan
 * @returns {boolean}
 */
function isValidScanShape(scan) {
  if (!scan || typeof scan !== "object") return false;
  if (!scan.meta || typeof scan.meta !== "object") return false;
  return typeof scan.meta.lastRun === "string";
}

/** Drops the oldest entries past the limit, with their files. */
function trimHistory(history) {
  for (const removed of history.splice(MAX_HISTORY)) {
    try {
      fs.rmSync(path.join(SCANS_DIR, `${removed.id}.json`), { force: true });
    } catch {
      /* best effort */
    }
  }
  return history;
}

export function saveScan(scanResult) {
  if (!isValidScanShape(scanResult)) {
    throw new Error("Invalid scan result shape");
  }
  ensureDataDir();
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const entry = {
    id,
    timestamp: scanResult.meta.lastRun,
    reposScanned: scanResult.meta.reposScanned,
    totalItems: scanResult.meta.totalItems,
    elapsed: scanResult.meta.elapsed,
  };

  atomicWriteJson(path.join(SCANS_DIR, `${id}.json`), scanResult);

  const history = getHistory();
  history.unshift(entry);

  atomicWriteJson(HISTORY_FILE, trimHistory(history));
  return id;
}

/**
 * Add scans from shared storage that this machine does not have yet.
 * @param {object[]} scans
 * @returns {boolean} whether anything was added
 */
export function importScans(scans) {
  ensureDataDir();
  const history = getHistory();
  const known = new Set(history.map((h) => h.timestamp));
  const fresh = scans.filter((s) => isValidScanShape(s) && Date.parse(s.meta.lastRun) && !known.has(s.meta.lastRun));
  if (!fresh.length) return false;

  for (const scan of fresh) {
    const { lastRun, reposScanned, totalItems, elapsed } = scan.meta;
    const id = `${Date.parse(lastRun).toString(36)}shared`;
    atomicWriteJson(path.join(SCANS_DIR, `${id}.json`), scan);
    history.push({ id, timestamp: lastRun, reposScanned, totalItems, elapsed });
  }
  history.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  atomicWriteJson(HISTORY_FILE, trimHistory(history));
  return true;
}

/**
 * Overwrite an existing scan JSON file without touching history (e.g. branch delete).
 * @param {string} id
 * @param {object} scanResult
 */
export function writeScanPayload(id, scanResult) {
  if (!id || !isValidScanShape(scanResult)) return;
  ensureDataDir();
  const filePath = path.join(SCANS_DIR, `${id}.json`);
  if (!fs.existsSync(filePath)) return;
  atomicWriteJson(filePath, scanResult);
}

/**
 * @returns {string|null}
 */
export function getLatestHistoryId() {
  const history = getHistory();
  return history.length ? history[0].id : null;
}

export function getScan(id) {
  if (!/^[a-z0-9]+$/i.test(String(id))) return null;
  ensureDataDir();
  const filePath = path.join(SCANS_DIR, `${id}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    if (!isValidScanShape(data)) {
      console.error(`Scan ${id}.json failed schema check`);
      return null;
    }
    return data;
  } catch (err) {
    console.error(`Corrupt scan file ${id}.json:`, err.message);
    return null;
  }
}

export function getLatestScan() {
  const history = getHistory();
  if (history.length === 0) return null;
  return getScan(history[0].id);
}

export function getPreviousScan() {
  const history = getHistory();
  if (history.length < 2) return null;
  return getScan(history[1].id);
}

export function getHistory() {
  ensureDataDir();
  if (!fs.existsSync(HISTORY_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(HISTORY_FILE, "utf-8"));
  } catch (err) {
    console.error("Corrupt history.json:", err.message);
    return [];
  }
}
