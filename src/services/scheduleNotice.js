const DAY_MS = 24 * 60 * 60 * 1000;
const GITHUB_LIMIT_DAYS = 60;
const WARN_AFTER_DAYS = 45;

/**
 * GitHub switches off scheduled workflows in public repos after 60 days without
 * activity. That would stop this digest silently, so it announces it in advance.
 */
export function scheduleNotice(repos, env = process.env, now = Date.now()) {
  if (env.GITHUB_ACTIONS !== "true" || !env.GITHUB_REPOSITORY) return null;
  const self = repos.find((r) => r.full_name.toLowerCase() === env.GITHUB_REPOSITORY.toLowerCase());
  if (!self || self.private || !self.pushed_at) return null;
  const idle = Math.floor((now - new Date(self.pushed_at).getTime()) / DAY_MS);
  if (idle < WARN_AFTER_DAYS) return null;
  const left = Math.max(0, GITHUB_LIMIT_DAYS - idle);
  return `This daily digest may stop ${left ? `in about ${left} days` : "any day now"}: GitHub switches off schedules in public repos after 60 days without activity. Push any commit to ${self.full_name} to keep it running.`;
}
