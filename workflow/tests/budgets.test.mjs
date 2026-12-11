import assert from 'node:assert/strict';
import { runCode } from './node-code.mjs';

const text = (chars) => 'x'.repeat(chars);

// WhatsApp: a run reads at most MAX_WHATSAPP_CHARS; the rest waits for the next run.
const whatsapp = (messages) => runCode('Filter Messages', {
  nodes: {
    'Define Window': [{ since: '2026-12-10T00:00:00Z', until: '2026-12-10T12:00:00Z' }],
    'Get Allowed Chats': [{ jid: 'a@g.us' }, { jid: 'b@g.us' }],
  },
  input: [{ structuredContent: messages }],
})[0];
const wa = (id, timestamp, content, chat_jid = 'a@g.us', media_type = '') => ({ id, chat_jid, timestamp, content, media_type });

let r = whatsapp([wa('m1', '2026-12-10T01:00:00Z', 'hola'), wa('m2', '2026-12-10T02:00:00Z', 'chao', 'b@g.us')]);
assert.deepEqual(r.messages.map((m) => m.id), ['m1', 'm2']);
assert.equal(r.until, '2026-12-10T12:00:00Z');

r = whatsapp([
  wa('m3', '2026-12-10T03:00:00Z', text(25000)),
  wa('m1', '2026-12-10T01:00:00Z', text(25000)),
  wa('m2', '2026-12-10T02:00:00Z', text(25000), 'b@g.us'),
  wa('v1', '2026-12-10T04:00:00Z', '', 'a@g.us', 'audio'),
]);
assert.deepEqual(r.messages.map((m) => m.id), ['m1', 'm2']);
assert.equal(r.until, '2026-12-10T02:00:00Z');
assert.deepEqual(r.voice_notes, []);

// Messages with the same timestamp stay together: the next run starts strictly after it.
r = whatsapp([
  wa('m1', '2026-12-10T01:00:00Z', text(25000)),
  wa('m2', '2026-12-10T02:00:00Z', text(25000)),
  wa('m3', '2026-12-10T02:00:00Z', text(25000), 'b@g.us'),
  wa('m4', '2026-12-10T03:00:00Z', 'después'),
]);
assert.deepEqual(r.messages.map((m) => m.id), ['m1', 'm2', 'm3']);
assert.equal(r.until, '2026-12-10T02:00:00Z');

// One message larger than the limit is still read, so a run always makes progress.
r = whatsapp([wa('m1', '2026-12-10T01:00:00Z', text(90000)), wa('m2', '2026-12-10T02:00:00Z', 'después')]);
assert.deepEqual(r.messages.map((m) => m.id), ['m1']);
assert.equal(r.until, '2026-12-10T01:00:00Z');

// Telegram: the oldest messages across chats fit MAX_TELEGRAM_CHARS; each chat's position stops at what was read.
const merge = (byChat) => runCode('Merge Sources', {
  nodes: {
    'WhatsApp Result': [{ transcript: '', message_count: 0, source_errors: [], message_index: {}, wa_images: [] }],
    'Gmail Result': [{ sections: [], message_index: {}, count: 0, source_errors: [], positions: [{ source: 'gmail:personal', processed_until: '2026-12-10T12:00:00.000Z' }] }],
    'Fetch Telegram Messages': byChat,
    'Plan Telegram Fetch': [{ chat_id: '1', title: 'Uno' }, { chat_id: '2', title: 'Dos' }],
  },
  input: byChat,
})[0];
const tg = (id, date, chars) => ({ id, date, text: text(chars), sender: 'Ana' });
r = merge([
  { messages: [tg(10, '2026-12-10T01:00:00Z', 12000), tg(11, '2026-12-10T03:00:00Z', 12000)] },
  { messages: [tg(50, '2026-12-10T02:00:00Z', 12000), tg(51, '2026-12-10T04:00:00Z', 12000)] },
]);
assert.equal(r.telegram_count, 2);
assert.deepEqual(r.telegram_positions, [{ chat_id: '1', tasks_last_id: 10 }, { chat_id: '2', tasks_last_id: 50 }]);
assert.match(r.transcript, /id=10 /);
assert.doesNotMatch(r.transcript, /id=11 |id=51 /);
assert.deepEqual(r.gmail_positions, [{ source: 'gmail:personal', processed_until: '2026-12-10T12:00:00.000Z' }]);

// Gmail: each account has its own checkpoint, independent of WhatsApp.
const plan = runCode('Plan Gmail', {
  nodes: {
    'Define Window': [{ since: '2026-12-10T10:00:00.000Z', until: '2026-12-10T11:00:00.000Z' }],
    'Get Gmail Checkpoints': [{ source: 'whatsapp', processed_until: '2026-12-10T10:00:00.000Z' }, { source: 'gmail:personal', processed_until: '2026-12-10T08:00:00.000Z' }],
  },
})[0];
const personal = plan.accounts.find((account) => account.alias === 'personal');
const valles = plan.accounts.find((account) => account.alias === 'valles');
assert.equal(personal.since, '2026-12-10T08:00:00.000Z');
assert.equal(personal.until, '2026-12-10T11:00:00.000Z');
assert.equal(personal.q, 'after:' + Date.parse('2026-12-10T08:00:00Z') / 1000 + ' before:' + (Date.parse('2026-12-10T11:00:00Z') / 1000 + 1) + ' {category:primary in:sent} -in:chats');
assert.equal(valles.since, '2026-12-10T10:00:00.000Z');
assert.ok(personal.limit > 0);

// Gmail Jobs fetches only the oldest emails when the list is longer than the account's limit.
const jobs = runCode('Gmail Jobs (personal)', {
  nodes: { 'Plan Gmail': [{ accounts: [{ alias: 'personal', limit: 2 }] }] },
  input: [{ messages: [{ id: 'new' }, { id: 'mid' }, { id: 'old' }] }],
});
assert.deepEqual(jobs.map((job) => job.id), ['mid', 'old']);
assert.deepEqual(runCode('Gmail Jobs (personal)', { nodes: { 'Plan Gmail': [{ accounts: [{ alias: 'personal', limit: 2 }] }] }, input: [{ resultSizeEstimate: 0 }] }), [{}]);

console.log('budgets ok');
