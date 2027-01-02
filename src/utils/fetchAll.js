/**
 * Fetch every page by following the `Link: rel="next"` header. Works for both
 * page-numbered endpoints and cursor-based ones such as Dependabot alerts.
 */
export async function fetchAll(method, params, pick = (data) => data) {
  const rows = [];
  let next = { per_page: 100, ...params };
  while (next) {
    const { data, headers } = await method(next);
    rows.push(...pick(data));
    const url = /<([^>]+)>;\s*rel="next"/.exec(headers?.link ?? "")?.[1];
    next = url
      ? { ...next, ...Object.fromEntries([...new URL(url).searchParams].filter(([k]) => k === "page" || k === "after")) }
      : null;
  }
  return rows;
}
