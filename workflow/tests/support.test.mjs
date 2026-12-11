import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nodeCode, runCode } from './node-code.mjs';

const workflow = JSON.parse(fs.readFileSync(new URL('../assistant.json', import.meta.url), 'utf8'));
const node = (name) => workflow.nodes.find((candidate) => candidate.name === name);
const OWNER = '__TELEGRAM_CHAT_ID__';
const parse = (text) => runCode('Parse Bot Update', {
  input: [{ headers: { 'x-relay-secret': '__BOT_RELAY_SECRET__' }, body: { update_id: 1, message: { message_id: 1, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, text } } }],
  now: { minute: 30, zoneName: 'America/Caracas' },
});

// /soporte on|off records whether I am on the Hyros support rotation; /soporte alone shows it.
assert.deepEqual(parse('/soporte on'), [{ action: 'support', value: 'on' }]);
assert.deepEqual(parse('/soporte OFF'), [{ action: 'support', value: 'off' }]);
assert.deepEqual(parse('/soporte'), [{ action: 'support' }]);
assert.equal(parse('/soporte quizás')[0].action, 'reply');
assert.match(parse('/help')[0].text, /\/soporte on\|off/);
assert.ok(node('Bot Action').parameters.rules.values.some((rule) => rule.outputKey === 'support'));
assert.equal(node('Save Support').parameters.dataTableId.value, '__DATA_TABLE_SETTINGS_ID__');
const text = (row) => runCode('Support Text', { nodes: { 'Read Support': row ? [row] : [] } })[0];
assert.equal(text({ key: 'support', value: 'on' }).action, 'reply');
assert.match(text({ key: 'support', value: 'on' }).text, /🛟 Rotación de soporte: <b>ON<\/b>/);
assert.match(text({ key: 'support', value: 'off' }).text, /<b>OFF<\/b>/);
assert.match(text(null).text, /<b>OFF<\/b>/);

// The work extraction knows whether I am on the rotation; the personal one never hears about it.
const context = { since: 's', until: 'u', memory: '(none)', known_facts: '(none)', open_tasks: '(none)', transcript: 'T' };
const clock = { toISO: () => '2026-12-10T07:00:00.000-04:00', zoneName: 'America/Caracas', toFormat: () => '-04:00' };
const prompt = (lane, support) => runCode('Extraction Prompt', { nodes: { 'Define Window': [{ lane }], ...(support ? { 'Get Support': [support] } : {}) }, input: [context], now: clock })[0].prompt;
assert.match(prompt('work', { value: 'on' }), /I am on the Hyros support rotation now/);
assert.match(prompt('work', { value: 'off' }), /I am not on the Hyros support rotation now/);
assert.match(prompt('work'), /I am not on the Hyros support rotation now/);
assert.doesNotMatch(prompt('personal', { value: 'on' }), /support rotation/);

// Work summaries and the work briefing remind me whether the rotation is on.
const created = { id: 'p1', properties: { Task: { title: [{ plain_text: 'Revisar HPC-12' }] }, Type: { select: { name: 'My action' } }, Status: { select: { name: 'To do' } } } };
const summary = (lane, support) => runCode('Build Run Summary', { nodes: { 'Define Window': [{ lane }], 'Create Notion Page': [created], 'Apply Guards': [{ guard: { dropped: [], held: [] } }], ...(support ? { 'Get Support': [support] } : {}) } })[0].text;
assert.match(summary('work', { value: 'on' }), /\n🛟 Soporte: ON$/);
assert.match(summary('work', { value: 'off' }), /\n🛟 Soporte: OFF$/);
assert.doesNotMatch(summary('personal', { value: 'on' }), /Soporte/);

assert.match(nodeCode('Build Briefing'), /const support = \$\('Get Support \(briefing\)'\)\.isExecuted/);
const morning = { setLocale: () => ({ toFormat: () => 'jueves 10 dic' }) };
const compose = (briefing) => runCode('Compose Briefing', { nodes: { 'Build Briefing': [{ agenda: 'x', channel_transcript: '', source_errors: [], ...briefing }] }, now: morning });
assert.match(compose({ work_agenda: '🎯 Revisar HD-1', support: 'on' }).at(-1).text, /^💼 <b>Trabajo<\/b> · 🛟 Soporte: ON\n/);
assert.match(compose({ work_agenda: '🎯 Revisar HD-1', support: 'off' }).at(-1).text, /^💼 <b>Trabajo<\/b> · 🛟 Soporte: OFF\n/);
// While the rotation is on, the reminder comes even without work tasks, so I remember to turn it off.
assert.match(compose({ work_agenda: '', support: 'on' }).at(-1).text, /Soporte: ON/);
assert.ok(compose({ work_agenda: '', support: 'off' }).every((chunk) => !chunk.text.includes('Trabajo')));

console.log('support ok');
