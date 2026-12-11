import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runCode } from './node-code.mjs';

const workflow = JSON.parse(fs.readFileSync(new URL('../assistant.json', import.meta.url), 'utf8'));
const node = (name) => workflow.nodes.find((candidate) => candidate.name === name);
const page = (title, due, { type = 'My action', status = 'To do', area = 'Personal' } = {}) => ({ properties: {
  Task: { type: 'title', title: [{ plain_text: title }] }, Due: { type: 'date', date: due ? { start: due } : null },
  Type: { type: 'select', select: { name: type } }, Status: { type: 'select', select: { name: status } }, Area: { type: 'select', select: { name: area } },
} });
const now = { toISO: () => '2026-12-10T10:30:00.000Z', zoneName: 'America/Caracas' };
const plan = (pages) => runCode('Plan Reminders', { nodes: { 'Get Due Tasks': [{ results: pages }] }, now });

// Each hourly check (at :30) reminds what is due 90 to 150 minutes later, so every timed task is reminded once, about two hours ahead.
const [reminder] = plan([
  page('Llamar al banco', '2026-12-10T12:30:00.000Z'),
  page('Daily de Integrations', '2026-12-10T08:59:00.000-04:00', { type: 'Event', area: 'Hyros/Ensolvers' }),
  page('Muy pronto', '2026-12-10T11:00:00.000Z'),
  page('Más tarde', '2026-12-10T13:00:00.000Z'),
  page('Solo fecha', '2026-12-10'),
  page('Que Ana mande el informe', '2026-12-10T12:00:00.000Z', { type: 'Waiting on', status: 'Waiting' }),
  page('Ya hecho', '2026-12-10T12:00:00.000Z', { status: 'Done' }),
]);
assert.equal(reminder.text, '⏰ <b>En unas 2 horas</b>\n🎯 Llamar al banco · 08:30\n📅 Daily de Integrations · 08:59');
assert.deepEqual(plan([page('Solo fecha', '2026-12-10')]), []);
assert.deepEqual(plan([page('<b>x</b> & y', '2026-12-10T12:00:00.000Z')])[0].text.split('\n')[1], '🎯 &lt;b&gt;x&lt;/b&gt; &amp; y · 08:00');

// Only Notion is read and only Telegram is written: no model sees the tasks.
const body = node('Get Due Tasks').parameters.jsonBody;
assert.match(body, /does_not_equal: 'Done'/);
assert.match(body, /property: 'Due'/);
assert.deepEqual(node('Every Hour (reminders)').parameters.rule.interval, [{ field: 'hours', triggerAtMinute: 30 }]);

console.log('reminders ok');
