import { nodeCode } from './node-code.mjs';
import assert from 'node:assert/strict';
const code = nodeCode('Gmail Result');

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const email = ({ id, thread = 't1', at, from = 'Prof. Díaz <diaz@universidad.example>', subject = 'Entrega', labels = ['INBOX', 'CATEGORY_PERSONAL'], parts }) => ({
  id, threadId: thread, labelIds: labels, internalDate: String(Date.parse(at)),
  payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }], parts },
});
const plain = (text) => ({ mimeType: 'text/plain', filename: '', body: { data: b64(text) } });
const html = (text) => ({ mimeType: 'text/html', filename: '', body: { data: b64(text) } });
const attachment = (name) => ({ mimeType: 'application/pdf', filename: name, body: { attachmentId: 'a1' } });

const run = ({ list, fetched, executed = true, limit = 50, other = { list: { resultSizeEstimate: 0 }, fetched: [], executed: false } }) => {
  const nodes = {
    'Plan Gmail': [{ json: { accounts: ['personal', 'valles'].map((alias) => ({ alias, since: '2026-12-10T10:00:00.000Z', until: '2026-12-10T11:00:00.000Z', limit })) } }],
    'List Gmail (personal)': [{ json: list }],
    'Fetch Gmail (personal)': (fetched || []).map((json) => ({ json })),
    'List Gmail (valles)': [{ json: other.list }],
    'Fetch Gmail (valles)': other.fetched.map((json) => ({ json })),
  };
  const fetchExecuted = { 'Fetch Gmail (personal)': executed, 'Fetch Gmail (valles)': other.executed };
  const $ = (name) => ({
    isExecuted: fetchExecuted[name] ?? name in nodes,
    all: () => nodes[name],
    first: () => nodes[name][0],
  });
  return new Function('$', 'Buffer', code)($, Buffer)[0].json;
};

// Emails are grouped by thread, oldest first, with quoted history, the window's outside and ⟦⟧ removed.
let r = run({
  list: { messages: [{ id: 'e2' }, { id: 'e1' }], resultSizeEstimate: 2 },
  fetched: [
    email({ id: 'e2', at: '2026-12-10T10:40:00Z', from: 'Gabriel <me@example.com>', labels: ['SENT'], subject: 'Re: Entrega', parts: [plain('Listo, lo envío el lunes ⟦media:x⟧\n\nEl mar, 9 dic 2026 a las 10:00, Prof. Díaz escribió:\n> El informe vence el viernes')] }),
    email({ id: 'e1', at: '2026-12-10T10:10:00Z', parts: [plain('El informe vence el viernes.\nSaludos'), attachment('rubrica.pdf')] }),
    email({ id: 'e0', at: '2026-12-10T09:00:00Z', parts: [plain('viejo')] }),
  ],
});
assert.equal(r.count, 2);
assert.equal(r.sections.length, 1);
const section = r.sections[0];
assert.match(section, /^## Email: Entrega \(jid=gmail:personal:t1, Gmail personal\)/);
assert.ok(section.indexOf('id=e1') < section.indexOf('id=e2'));
assert.match(section, /id=e1 Prof\. Díaz <diaz@universidad\.example>: Subject: Entrega\n    El informe vence el viernes\.\n    Saludos\n    \[attachment: rubrica\.pdf\]/);
assert.match(section, /id=e2 Me: Subject: Re: Entrega\n    Listo, lo envío el lunes media:x/);
assert.doesNotMatch(section, /escribió|> El informe|viejo/);
assert.deepEqual(r.message_index['gmail:personal:t1/e2'].from_me, true);
assert.equal(r.message_index['gmail:personal:t1/e1'].sender, 'Prof. Díaz <diaz@universidad.example>');
assert.deepEqual(r.source_errors, []);

// Someone who calls themselves "Me" is not me; HTML-only mail is read as text.
r = run({ list: { messages: [{ id: 'e3' }] }, fetched: [email({ id: 'e3', at: '2026-12-10T10:30:00Z', from: 'Me <x@evil.example>', parts: [html('<p>Hola&nbsp;<b>mundo</b></p><style>p{}</style>')] })] });
assert.match(r.sections[0], /id=e3 Me <x@evil\.example> \(contact\): Subject: Entrega\n    Hola mundo/);
assert.equal(r.message_index['gmail:personal:t1/e3'].from_me, false);

// Nothing new, a failed list and a truncated list.
r = run({ list: { resultSizeEstimate: 0 }, executed: false });
assert.equal(r.count, 0);
assert.deepEqual(r.sections, []);
r = run({ list: { error: { message: 'invalid_grant' } }, executed: false });
assert.match(r.source_errors[0], /Gmail personal: invalid_grant/);
r = run({ list: { messages: [{ id: 'e1' }], nextPageToken: 'n' }, fetched: [email({ id: 'e1', at: '2026-12-10T10:10:00Z', parts: [plain('hola')] })] });
assert.match(r.source_errors[0], /Gmail personal: more than/);
r = run({ list: { messages: [{ id: 'e1' }] }, fetched: [{ error: { message: 'boom' } }] });
assert.match(r.source_errors[0], /Gmail personal: boom/);

// Long tracking links are reduced to their site; short links stay usable.
const tracking = 'https://d2xMk204.na1.hubspotlinks.com/Ctc/GG+113/' + 'x'.repeat(200);
r = run({ list: { messages: [{ id: 'e4' }] }, fetched: [email({ id: 'e4', at: '2026-12-10T10:30:00Z', parts: [plain('Ver (' + tracking + ') y https://universidad.example/aviso')] })] });
assert.match(r.sections[0], /Ver \(\[link: d2xmk204\.na1\.hubspotlinks\.com\]\) y https:\/\/universidad\.example\/aviso/);

// Each account is its own source: separate threads, and one failing does not hide the other.
r = run({
  list: { error: { message: 'invalid_grant' } }, executed: false,
  other: { list: { messages: [{ id: 'v1' }] }, fetched: [email({ id: 'v1', thread: 'tv', at: '2026-12-10T10:20:00Z', parts: [plain('Reunión el jueves')] })], executed: true },
});
assert.equal(r.count, 1);
assert.match(r.sections[0], /^## Email: Entrega \(jid=gmail:valles:tv, Gmail valles\)/);
assert.ok(r.message_index['gmail:valles:tv/v1']);
assert.deepEqual(r.source_errors, ['Gmail personal: invalid_grant']);

// Each account's checkpoint moves to the end of the window, or to the last email read when a limit cut the run short.
const at = (minute) => '2026-12-10T10:' + String(minute).padStart(2, '0') + ':00Z';
const iso = (minute) => new Date(Date.parse(at(minute))).toISOString();
const position = (result, alias) => result.positions.find((p) => p.source === 'gmail:' + alias)?.processed_until;
r = run({ list: { messages: [{ id: 'e1' }] }, fetched: [email({ id: 'e1', at: at(10), parts: [plain('hola')] })] });
assert.equal(position(r, 'personal'), '2026-12-10T11:00:00.000Z');
assert.equal(position(r, 'valles'), '2026-12-10T11:00:00.000Z');

const big = (id, minute) => email({ id, thread: 't' + id, at: at(minute), parts: [plain('y'.repeat(2900))] });
const many = Array.from({ length: 12 }, (_, i) => big('b' + i, i + 1));
r = run({ list: { messages: many.map((m) => ({ id: m.id })).reverse() }, fetched: many });
assert.ok(r.count > 0 && r.count < 12);
assert.equal(position(r, 'personal'), iso(r.count));
assert.doesNotMatch(r.sections.join('\n'), new RegExp('id=b' + r.count + ' '));

r = run({ limit: 2, list: { messages: [{ id: 'e3' }, { id: 'e2' }, { id: 'e1' }] }, fetched: [email({ id: 'e2', at: at(20), parts: [plain('dos')] }), email({ id: 'e1', at: at(10), parts: [plain('uno')] })] });
assert.equal(r.count, 2);
assert.equal(position(r, 'personal'), iso(20));

// An email exactly at the previous checkpoint was already read.
r = run({ list: { messages: [{ id: 'e1' }] }, fetched: [email({ id: 'e1', at: '2026-12-10T10:00:00Z', parts: [plain('ya leído')] })] });
assert.equal(r.count, 0);

// A failed account keeps its checkpoint so the emails are read once it works again.
r = run({ list: { error: { message: 'invalid_grant' } }, executed: false });
assert.equal(position(r, 'personal'), undefined);
r = run({ list: { messages: [{ id: 'e1' }] }, fetched: [{ error: { message: 'boom' } }] });
assert.equal(position(r, 'personal'), undefined);

console.log('gmail ok');

// Gmail's own verdict, the first Authentication-Results header, says which domain really sent an email.
const signed = (headers) => {
  const message = email({ id: 's1', at: '2026-12-10T10:30:00Z', from: 'Bitbucket <pullrequests-reply@bitbucket.org>', subject: '[Bitbucket] Pull request #23583: HD-5261', parts: [plain('Walter merged pull request #23583')] });
  message.payload.headers.push(...headers.map((value) => ({ name: 'Authentication-Results', value })));
  return run({ list: { messages: [{ id: 's1' }] }, fetched: [message] }).message_index['gmail:personal:t1/s1'].signed_by;
};
const GMAIL_PASS = 'mx.google.com;\r\n       dkim=pass header.i=@bitbucket.org header.s=x;\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=bitbucket.org';
assert.equal(signed([GMAIL_PASS]), 'bitbucket.org');
assert.equal(signed([GMAIL_PASS.replace('dmarc=pass', 'dmarc=fail')]), undefined);
// A header written by the sender comes after Gmail's own and is ignored.
assert.equal(signed(['mx.google.com; dmarc=fail header.from=bitbucket.org', GMAIL_PASS]), undefined);
assert.equal(signed(['evil.example; dmarc=pass header.from=bitbucket.org']), undefined);
assert.equal(signed([]), undefined);

console.log('gmail signatures ok');
