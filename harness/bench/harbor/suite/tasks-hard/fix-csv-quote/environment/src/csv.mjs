export function parseCsvLine(text) {
  if (text === '') {
    return [];
  }
  return text.split(',');
}
