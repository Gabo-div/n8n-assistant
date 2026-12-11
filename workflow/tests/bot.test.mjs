import assert from 'node:assert/strict';
import { runCode } from './node-code.mjs';

// The exported workflow holds placeholders where the owner's chat ID and the relay secret go.
const OWNER = '__TELEGRAM_CHAT_ID__';
const SECRET = '__BOT_RELAY_SECRET__';
const owner = { id: OWNER, first_name: 'Yo' };
const parse = (body, { secret = SECRET, minute = 30 } = {}) =>
  runCode('Parse Bot Update', { input: [{ headers: { 'x-relay-secret': secret }, body }], now: { minute, zoneName: 'America/Caracas' } });
const message = (text, from = owner) => ({ update_id: 1, message: { message_id: 7, from, chat: { id: from.id, type: 'private' }, text } });
const callback = (data, text, from = owner) => ({ update_id: 2, callback_query: { id: 'q1', from, data, message: { message_id: 9, chat: { id: OWNER }, text } } });

// Only the owner, through the relay, is heard.
assert.deepEqual(parse(message('/status'), { secret: 'wrong' }), []);
assert.deepEqual(parse(message('/status', { id: 999 })), []);
assert.deepEqual(parse(callback('mem:ok:431f2b92-6d0a-80ea-9671-d15a666d4ffb', 'x', { id: 999 })), []);

let [r] = parse(message('/help'));
assert.equal(r.action, 'reply');
assert.match(r.text, /\/status[\s\S]*\/run[\s\S]*\/allow/);
assert.equal(parse(message('/start'))[0].action, 'reply');
assert.equal(parse(message('/status@MiBot'))[0].action, 'status');
assert.equal(parse(message('/run'))[0].action, 'run');
// Around the hour the scheduled run reads the same window, so /run waits.
for (const minute of [57, 0, 3]) {
  [r] = parse(message('/run'), { minute });
  assert.equal(r.action, 'reply');
  assert.match(r.text, /espera/i);
}
[r] = parse(message('/allow  confirmación '));
assert.deepEqual(r, { action: 'search', query: 'confirmación' });
assert.equal(parse(message('/allow'))[0].action, 'reply');
[r] = parse(message('hola'));
assert.equal(r.action, 'reply');
assert.match(r.text, /\/help/);

// Buttons: adding a chat to the allowlist.
[r] = parse(callback('allow:wa:120363430537098331@g.us', '💬 WhatsApp · Confirmación <Adultos>'));
assert.deepEqual(r, {
  action: 'allow', source: 'wa', id: '120363430537098331@g.us', name: 'Confirmación <Adultos>',
  query_id: 'q1', chat_id: OWNER, message_id: 9, answer: 'Agregado', edit_text: '✅ Agregado a la lista: Confirmación &lt;Adultos&gt; (WhatsApp)',
});
[r] = parse(callback('allow:tg:-1001234', '✈️ Telegram · Canal UNI'));
assert.equal(r.source, 'tg');
assert.equal(r.id, '-1001234');
assert.equal(r.name, 'Canal UNI');
[r] = parse(callback('allow:wa:evil; drop', 'x'));
assert.equal(r.action, 'ack');

// Buttons: confirming or rejecting a memory proposal.
[r] = parse(callback('mem:ok:431f2b92-6d0a-80ea-9671-d15a666d4ffb', '🧠 Propuesta de memoria:\nEl chat "X" es de la uni'));
assert.equal(r.action, 'memory');
assert.equal(r.page_id, '431f2b92-6d0a-80ea-9671-d15a666d4ffb');
assert.equal(r.status, 'Confirmed');
assert.equal(r.edit_text, '🧠 El chat "X" es de la uni\n✅ Confirmado');
[r] = parse(callback('mem:no:431f2b92-6d0a-80ea-9671-d15a666d4ffb', '🧠 Propuesta de memoria:\nAlgo'));
assert.equal(r.status, 'Rejected');
assert.match(r.edit_text, /❌ Rechazado$/);

// /allow search: chats from both sources whose name contains the text, ignoring accents and case.
const search = (wa, tg, query = 'confirmacion') => runCode('Chat Matches', {
  nodes: { 'Parse Bot Update': [{ action: 'search', query }], 'Bot WhatsApp Chats': [wa], 'Bot Telegram Chats': tg },
});
const options = search(
  { structuredContent: { result: [{ jid: '120363430537098331@g.us', name: 'Confirmación Adultos 2026' }, { jid: '584@s.whatsapp.net', name: 'Mamá' }] } },
  [{ id: -1001, title: 'Confirmaciones UNEG', kind: 'channel' }, { id: -1002, title: 'Otro' }],
);
assert.deepEqual(options, [
  { text: '💬 WhatsApp · Confirmación Adultos 2026', callback_data: 'allow:wa:120363430537098331@g.us' },
  { text: '✈️ Telegram · Confirmaciones UNEG', callback_data: 'allow:tg:-1001' },
]);
const none = search({ structuredContent: { result: [] } }, [{ error: { message: 'not logged in' } }], 'zzz');
assert.equal(none.length, 1);
assert.equal(none[0].callback_data, undefined);
assert.match(none[0].text, /zzz/);

// /status
[r] = runCode('Status Text', {
  nodes: {
    'Bot Checkpoints': [{ source: 'whatsapp', processed_until: '2026-12-11T01:07:47.419Z' }, { source: 'gmail:personal', processed_until: '2026-12-11T01:07:47.419Z' }],
    'Bot WhatsApp Status': [{ structuredContent: { state: 'connected', connected: true } }],
    'Bot Telegram Health': [{ authorized: false }],
    'Bot Review Count': [{ results: [{}, {}, {}] }],
  },
});
assert.match(r.text, /WhatsApp: ✅/);
assert.match(r.text, /Telegram: ⚠️/);
assert.match(r.text, /whatsapp 21:07/);
assert.match(r.text, /gmail:personal 21:07/);
assert.match(r.text, /Por revisar: 3/);

// Memory proposals arrive as their own messages, with buttons.
const proposals = runCode('Proposal Messages', {
  input: [{ id: 'p-1', properties: { Fact: { title: [{ plain_text: 'Mi grupo <1>' }] } } }, { body: null }],
});
assert.deepEqual(proposals, [{ text: '🧠 Propuesta de memoria:\nMi grupo &lt;1&gt;', ok: 'mem:ok:p-1', no: 'mem:no:p-1' }]);

console.log('bot ok');
