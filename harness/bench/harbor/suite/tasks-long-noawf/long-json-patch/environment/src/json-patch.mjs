// Splits a pointer on slashes and edits the input directly.
export function applyPatch(document, patch) {
  for (const operation of patch) {
    const tokens = operation.path.split('/').slice(1);
    let parent = document;
    for (const token of tokens.slice(0, -1)) {
      parent = parent[token];
    }
    const key = tokens[tokens.length - 1];
    if (parent === undefined || parent === null) {
      throw new Error(`missing parent for ${operation.path}`);
    }
    if (operation.op === 'add') {
      if (Array.isArray(parent)) {
        parent[key] = operation.value;
      } else {
        parent[key] = operation.value;
      }
    } else if (operation.op === 'replace') {
      parent[key] = operation.value;
    } else if (operation.op === 'remove') {
      if (Array.isArray(parent)) {
        parent.splice(key, 1);
      } else {
        delete parent[key];
      }
    } else {
      throw new Error(`unsupported operation: ${operation.op}`);
    }
  }
  return document;
}
