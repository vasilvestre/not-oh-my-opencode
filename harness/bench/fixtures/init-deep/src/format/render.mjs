export function render(node) {
  return node.children.map((child) => child.value).join(' ');
}
