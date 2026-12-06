/** A clean list of ids from a JSON string or an array: drops blanks, duplicates and anything that isn't text. */
export function parseIdList(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  const ids = list.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean);
  return [...new Set(ids)].slice(0, 200);
}
