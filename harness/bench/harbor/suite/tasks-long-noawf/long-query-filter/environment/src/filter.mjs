// Splits the text on AND and compares the row value with the raw literal text.
export function compileFilter(expression) {
  const clauses = String(expression).split('AND').map((clause) => clause.trim());
  return (row) => clauses.every((clause) => {
    const [rawField, rawValue] = clause.split('=');
    if (rawValue === undefined) return false;
    const field = rawField.trim();
    const value = rawValue.trim();
    return row[field] === value;
  });
}
