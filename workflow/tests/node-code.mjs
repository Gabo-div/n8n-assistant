import fs from 'node:fs';

const workflow = JSON.parse(fs.readFileSync(new URL('../assistant.json', import.meta.url), 'utf8'));

export function nodeCode(name) {
  const node = workflow.nodes.find((candidate) => candidate.name === name);
  if (!node?.parameters?.jsCode) throw new Error('No Code node named ' + name);
  return node.parameters.jsCode;
}

// Runs a Code node with other nodes' outputs given as { 'Node name': [json, ...] }; a node left out counts as not executed.
export function runCode(name, { nodes = {}, input = [] } = {}) {
  const items = (list) => list.map((json) => ({ json }));
  const $ = (node) => ({
    isExecuted: node in nodes,
    all: () => items(nodes[node] ?? []),
    first: () => items(nodes[node] ?? [])[0],
  });
  const $input = { all: () => items(input), first: () => items(input)[0] };
  return new Function('$', '$input', 'Buffer', nodeCode(name))($, $input, Buffer).map((item) => item.json);
}
