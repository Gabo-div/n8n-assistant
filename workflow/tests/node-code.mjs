import fs from 'node:fs';

const workflow = JSON.parse(fs.readFileSync(new URL('../assistant.json', import.meta.url), 'utf8'));

export function nodeCode(name) {
  const node = workflow.nodes.find((candidate) => candidate.name === name);
  if (!node?.parameters?.jsCode) throw new Error('No Code node named ' + name);
  return node.parameters.jsCode;
}
