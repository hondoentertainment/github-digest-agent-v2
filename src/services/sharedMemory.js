import { planProgress } from "./fixPlan.js";
import { getLatestScan, importScans, saveScan } from "../utils/storage.js";
import { getSkips, saveSkips, withSkip } from "../utils/planSkips.js";
import { isStateRepoConfigured, readState, stateProblem, updateSkipState, writeScanState } from "../utils/stateRepo.js";

const PULL_EVERY_MS = 5 * 60 * 1000;

let pulledAt = -Infinity;
/** @type {Promise<boolean> | null} */
let pulling = null;
let problem = null;

/** Why shared storage is not working right now, or null. */
export const getMemoryProblem = () => problem;

async function attempt(work) {
  try {
    const value = await work();
    problem = null;
    return value;
  } catch (err) {
    problem = stateProblem(err);
    console.warn(`Shared storage failed: ${problem}`);
    return undefined;
  }
}

/**
 * Copy scans and skipped steps from the private state repo to this machine.
 * At most every five minutes. A failure is kept for display and never thrown.
 * @returns {Promise<boolean>} whether new scans arrived
 */
export function pullMemory() {
  if (!isStateRepoConfigured() || Date.now() - pulledAt < PULL_EVERY_MS) return pulling ?? Promise.resolve(false);
  pulledAt = Date.now();
  pulling = attempt(async () => {
    const { latest, history, skips } = await readState();
    saveSkips(skips);
    return importScans([latest, ...history].filter(Boolean));
  }).then((added) => {
    pulling = null;
    return Boolean(added);
  });
  return pulling;
}

/** Save a finished scan here and in the state repo, with what was cleared since the last one. */
export async function recordScan(scan) {
  if (scan.plan) {
    const progress = planProgress(scan, getLatestScan());
    if (progress) scan.plan.progress = progress;
  }
  saveScan(scan);
  if (isStateRepoConfigured()) await attempt(() => writeScanState(scan));
}

/** Throws when shared storage is set up but refused the change, so a skip is never silently lost. */
export async function setSkip(change) {
  const apply = (skips) => withSkip(skips, change);
  let skips;
  if (isStateRepoConfigured()) {
    try {
      skips = await updateSkipState(apply);
    } catch (err) {
      throw new Error(`Not saved: ${stateProblem(err)}.`);
    }
  } else {
    skips = apply(getSkips());
  }
  saveSkips(skips);
  return skips;
}
