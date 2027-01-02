import fs from "fs";
import { atomicWriteJson } from "./atomicWrite.js";
import { dataPath } from "./dataDir.js";

const file = () => dataPath("plan-skips.json");

/** @returns {Record<string, { tier: number, at: string }>} plan steps the owner decided not to do */
export function getSkips() {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    return {};
  }
}

export function saveSkips(skips) {
  atomicWriteJson(file(), skips);
}

export function withSkip(skips, { id, tier, skipped }) {
  const { [id]: _old, ...rest } = skips;
  return skipped ? { ...rest, [id]: { tier, at: new Date().toISOString() } } : rest;
}
