#!/usr/bin/env node
/**
 * One scheduled run: scan once, then deliver. Logs of public repos are public,
 * so this prints counts only and never repo names.
 */
import { runScan, deliverDigest } from "../src/index.js";
import { isEmailConfigured } from "../src/services/mailer.js";
import { getNotificationChannels } from "../src/services/notifier.js";
import { describeGaps } from "../src/utils/coverage.js";

const scan = await runScan();
if (scan.meta.reposScanned === 0) {
  console.log("::error::The token can see no repositories. Check DIGEST_GITHUB_TOKEN.");
  process.exit(1);
}
for (const line of describeGaps(scan)) console.log(`::warning::${line}`);
if (scan.meta.scheduleNotice) console.log(`::warning::${scan.meta.scheduleNotice}`);

const channels = getNotificationChannels();
if (!isEmailConfigured() && !channels.slack && !channels.discord) {
  console.log("::warning::The scan worked, but there is nowhere to send it. Add the SMTP_USER, SMTP_PASS and EMAIL_TO secrets, or a Slack or Discord webhook.");
  process.exit(0);
}
console.log("Delivered:", JSON.stringify(await deliverDigest(scan)));
