// The parser only reads enough of the string to get the numeric core.
export function parseVersion(text) {
  const [core, buildText] = String(text).split('+');
  const [numeric, prereleaseText] = core.split('-');
  const [major, minor, patch] = numeric.split('.').map(Number);
  return {
    major,
    minor,
    patch,
    prerelease: prereleaseText === undefined ? [] : prereleaseText.split('.'),
    build: buildText === undefined ? [] : buildText.split('.'),
  };
}

export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  const core = left.major - right.major || left.minor - right.minor || left.patch - right.patch;
  return Math.sign(core);
}
