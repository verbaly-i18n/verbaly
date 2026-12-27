import type { MessageTree } from './types';
import { warnOnce } from './warn';

const shared = new WeakSet<object>();

// a catalog read once for every instance a server makes: each takes it as it is, and none writes it
export function sharedCatalog(tree: MessageTree): Record<string, string> {
  const flat = flatten(tree);
  shared.add(flat);
  return flat;
}

export function readTree(tree: MessageTree): Record<string, string> {
  return shared.has(tree) ? (tree as Record<string, string>) : flatten(tree);
}

// null-prototype: lookup reads dict[loc][key], and a plain object answers toString
export function flatten(
  tree: MessageTree,
  prefix = '',
  out: Record<string, string> = Object.create(null) as Record<string, string>,
): Record<string, string> {
  // a catalog is untrusted input: a lazy loader, addMessages or a CMS never crosses the build gate
  for (const [key, value] of Object.entries(isGroup(tree) ? tree : {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else if (isGroup(value)) flatten(value, path, out);
    else warnOnce(`catalog value at "${path}" is not text, so the key renders as itself`);
  }
  return out;
}

function isGroup(value: unknown): value is MessageTree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
