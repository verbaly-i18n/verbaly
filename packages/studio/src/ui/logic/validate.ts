import { parse, parseIcu, type MessageNode } from 'verbaly';
// the gate's own file, bundled into the panel: one grammar, and the sentences `check` prints
import { validateMessage, validatePair } from '../../../../compiler/src/gate/validate';

export interface Param {
  name: string;
  inSource: boolean;
  inTarget: boolean;
}

export interface Preview {
  params: Param[];
  problems: string[];
}

function names(message: string): Set<string> {
  const out = new Set<string>();
  const walk = (nodes: MessageNode[]) => {
    for (const node of nodes) {
      if (node.kind !== 'param') continue;
      out.add(node.name);
      for (const [, body] of node.variants ?? []) walk(body);
    }
  };
  walk(parse(message, parseIcu));
  return out;
}

// what the editor says while you type: the server runs the same two checks again before it saves
export function preview(source: string, translated: string): Preview {
  const from = names(source);
  const to = names(translated);
  const params = [...new Set([...from, ...to])]
    .sort()
    .map((name) => ({ name, inSource: from.has(name), inTarget: to.has(name) }));
  const problems = [...validateMessage(translated), ...validatePair(source, translated)]
    .filter((issue) => issue.severity === 'error')
    .map((issue) => issue.message);
  return { params, problems: [...new Set(problems)] };
}
