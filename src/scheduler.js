import cron from "node-cron";
import dotenv from "dotenv";
dotenv.config();

import { runScan, deliverDigest } from "./index.js";
import { withScanLock } from "./utils/scanLock.js";
import { saveScan } from "./utils/storage.js";

import "./server.js";

const schedule = process.env.CRON_SCHEDULE || "0 7 * * *";

console.log(`⏰ Digest cron scheduled: ${schedule}`);

async function scheduledDigest() {
  try {
    await withScanLock(async () => {
      const scan = await runScan();
      // Save before sending, so a mail problem never loses the scan.
      saveScan(scan);
      await deliverDigest(scan);
    });
  } catch (err) {
    if (err.status === 409) {
      console.warn("⏭️ Skipping scheduled digest — scan already in progress");
    } else {
      console.error("❌ Scheduled digest failed:", err);
    }
  }
}

if (process.argv.includes("--now")) {
  console.log("🏃 Running digest immediately (--now flag)...\n");
  scheduledDigest();
}

cron.schedule(schedule, () => {
  console.log(`\n⏰ Cron triggered at ${new Date().toLocaleString()}`);
  scheduledDigest();
});
