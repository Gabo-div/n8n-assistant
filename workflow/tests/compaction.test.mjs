import { nodeCode } from './node-code.mjs';
import assert from 'node:assert/strict';
const planCode = nodeCode('Plan Compaction');
const applyCode = nodeCode('Apply Compaction');

const page = (id, fact, area, status = 'Confirmed') => ({
  id,
  parent: { type: 'data_source_id', data_source_id: 'mem-ds' },
  properties: {
    Fact: { type: 'title', title: [{ plain_text: fact }] },
    Area: { type: 'select', select: area ? { name: area } : null },
    Status: { type: 'select', select: status ? { name: status } : null },
  },
});
const plan = (pages) => new Function('$input', '$', planCode)({ all: () => [{ json: { results: pages } }] }, () => ({ isExecuted: false }))[0].json;

// Below the limit nothing is sent to the model.
let p = plan([page('a', 'Hecho corto', 'General')]);
assert.equal(p.needed, false);
assert.equal(p.facts.length, 1);

// Above the limit it is, and proposed or rejected facts are never part of it.
const long = 'x'.repeat(3100);
p = plan([page('a', long, 'General'), page('b', long, 'Work'), page('c', 'Propuesto', 'Work', 'Proposed'), page('d', 'Sin estado', null, null)]);
assert.equal(p.needed, true);
assert.deepEqual(p.facts.map((f) => f.id), ['a', 'b', 'd']);
assert.match(p.facts_text, /id=a \[General\] x+/);
assert.ok(p.chars > 6000);
assert.equal(p.data_source_id, 'mem-ds');

const facts = [
  { id: 'f1', fact: 'El chat "Dolita (antiguo Moneto)" es Dolita, mi proyecto hobby.', area: 'Dolita' },
  { id: 'f2', fact: 'En el chat "Dolita (antiguo Moneto)" se coordina la app y se reportan fallos.', area: 'Dolita' },
  { id: 'f3', fact: 'Estoy en el grupo 1 del curso SIC.', area: 'Courses' },
  { id: 'f4', fact: 'El chat "AULA VE-A" es del curso SIC.', area: 'Courses' },
  { id: 'f5', fact: 'Clases hasta el 26 de diciembre.', area: 'University' },
  { id: 'f6', fact: 'Retoman el 3 de enero.', area: 'University' },
];
const apply = (merges) => {
  const $ = (name) => ({ first: () => ({ json: {
    'Compact Memory': { output: { merges } },
    'Plan Compaction': { facts, data_source_id: 'mem-ds' },
  }[name] }) });
  return new Function('$', applyCode)($)[0].json;
};

// A valid merge creates the merged fact first, then trashes the originals.
let r = apply([{ ids: ['f1', 'f2'], fact: 'El chat "Dolita (antiguo Moneto)" es Dolita, mi proyecto hobby: se coordina la app y se reportan fallos.', area: 'dolita' }]);
assert.equal(r.requests.length, 3);
assert.equal(r.requests[0].method, 'POST');
assert.equal(r.requests[0].url, 'https://api.notion.com/v1/pages');
assert.equal(r.requests[0].body.parent.data_source_id, 'mem-ds');
assert.equal(r.requests[0].body.properties.Status.select.name, 'Confirmed');
assert.equal(r.requests[0].body.properties.Area.select.name, 'Dolita');
assert.match(JSON.stringify(r.requests[0].body.children), /mi proyecto hobby\./);
assert.deepEqual(r.requests.slice(1).map((q) => [q.method, q.url, q.body.in_trash]), [
  ['PATCH', 'https://api.notion.com/v1/pages/f1', true],
  ['PATCH', 'https://api.notion.com/v1/pages/f2', true],
]);
assert.equal(r.before, 6);
assert.equal(r.after, 5);
assert.deepEqual(r.rejected, []);

// Merges that lose a quoted chat name or a number, invent ids, have one fact, or reuse a fact are rejected.
r = apply([
  { ids: ['f3', 'f4'], fact: 'Estoy en el curso SIC.', area: 'courses' },
  { ids: ['f5', 'f6'], fact: 'Clases hasta el 26 de diciembre, retoman en enero.', area: 'university' },
  { ids: ['f1', 'zz'], fact: 'El chat "Dolita (antiguo Moneto)" es Dolita.', area: 'dolita' },
  { ids: ['f2'], fact: 'Solo uno', area: 'dolita' },
]);
assert.equal(r.requests.length, 0);
assert.equal(r.rejected.length, 4);

r = apply([
  { ids: ['f5', 'f6'], fact: 'Clases hasta el 26 de diciembre; retoman el 3 de enero.', area: 'university' },
  { ids: ['f6', 'f3'], fact: 'Retoman el 3 de enero. Estoy en el grupo 1 del curso SIC.', area: 'university' },
]);
assert.equal(r.requests.length, 3);
assert.equal(r.rejected.length, 1);

// The area must be one the merged facts already had.
r = apply([{ ids: ['f5', 'f6'], fact: 'Clases hasta el 26 de diciembre; retoman el 3 de enero.', area: 'work' }]);
assert.equal(r.requests[0].body.properties.Area.select.name, 'University');

// An empty entry from the model is noise, not a rejected merge.
r = apply([{ ids: [], fact: '', area: 'general' }]);
assert.equal(r.requests.length, 0);
assert.deepEqual(r.rejected, []);

console.log('compaction ok');
