export const REPO_CONCURRENCY = 8;
const SUMMARY_LINES = 15;

/**
 * Shape a scanner's result. `count` is everything found; `items` is capped, and
 * callers sort first, so the cap only ever drops the least important entries.
 * `found` is the full list for the fix plan; runScan removes it before saving.
 */
export function finishScan({ category, emoji, found, maxItems, coverage, line, empty }) {
  const extra = found.length - SUMMARY_LINES;
  return {
    category,
    emoji,
    count: found.length,
    items: found.slice(0, maxItems),
    found,
    coverage,
    summary: found.length
      ? found.slice(0, SUMMARY_LINES).map(line).join("\n") + (extra > 0 ? `\n• ...and ${extra} more` : "")
      : empty,
  };
}
