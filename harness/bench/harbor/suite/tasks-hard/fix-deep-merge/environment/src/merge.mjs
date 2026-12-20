export function deepMerge(base, patch) {
  const result = { ...base, ...patch };
  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (value === undefined) {
      result[key] = undefined;
    } else if (Array.isArray(value) && Array.isArray(base[key])) {
      result[key] = base[key].concat(value);
    }
  }
  return result;
}
