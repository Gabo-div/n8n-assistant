import assert from 'node:assert/strict';
import { runCode } from './node-code.mjs';

const KB = 1024;
const b64url = (text) => Buffer.from(text).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = (filename, mimeType, size, extra = {}) => ({ filename, mimeType, body: { attachmentId: 'att-' + filename, size }, headers: extra.headers || [] });
const email = (id, minute, parts, thread = 't-' + id) => ({
  id, threadId: thread, labelIds: ['INBOX'], internalDate: String(Date.parse('2026-12-10T10:' + String(minute).padStart(2, '0') + ':00Z')),
  payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: 'Prof <p@universidad.example>' }, { name: 'Subject', value: 'Material ' + id }], parts: [{ mimeType: 'text/plain', filename: '', body: { data: b64url('Adjunto el material') } }, ...parts] },
});
const plan = { accounts: ['personal', 'valles'].map((alias) => ({ alias, since: '2026-12-10T10:00:00.000Z', until: '2026-12-10T11:00:00.000Z', limit: 50 })) };

// Attachment Jobs picks PDFs and real pictures, oldest email first, and skips logos, inline images and huge files.
const jobs = (emails) => runCode('Attachment Jobs (personal)', { nodes: { 'Plan Gmail': [plan] }, input: emails });
let r = jobs([
  email('e2', 20, [part('foto.jpg', 'image/jpeg', 300 * KB)]),
  email('e1', 10, [
    part('rubrica.pdf', 'application/pdf', 80 * KB),
    part('logo.png', 'image/png', 4 * KB),
    part('firma.png', 'image/png', 60 * KB, { headers: [{ name: 'Content-Disposition', value: 'inline; filename="firma.png"' }] }),
    part('video.mp4', 'video/mp4', 900 * KB),
    part('enorme.pdf', 'application/pdf', 9000 * KB),
  ]),
  email('old', 0, [part('viejo.pdf', 'application/pdf', 50 * KB)]),
]);
assert.deepEqual(r.map((job) => [job.message_id, job.filename, job.kind]), [['e1', 'rubrica.pdf', 'document'], ['e2', 'foto.jpg', 'image']]);
assert.equal(r[0].attachment_id, 'att-rubrica.pdf');
assert.match(r[0].key, /^gm:personal:e1:/);
assert.notEqual(r[0].key, r[1].key);
assert.deepEqual(jobs([email('e1', 10, [part('logo.png', 'image/png', 3 * KB)])]), [{}]);
const many = Array.from({ length: 8 }, (_, i) => email('m' + i, i + 1, [part('doc' + i + '.pdf', 'application/pdf', 20 * KB)]));
assert.equal(jobs(many).length, 5);

// Gmail Result marks fetched attachments of the emails it keeps, and lists them for the media step without their bytes.
const e1 = email('e1', 10, [part('rubrica.pdf', 'application/pdf', 80 * KB), part('otro.pdf', 'application/pdf', 30 * KB)]);
const attachmentJobs = [
  { message_id: 'e1', attachment_id: 'att-rubrica.pdf', filename: 'rubrica.pdf', kind: 'document', mime: 'application/pdf', key: 'gm:personal:e1:0' },
  { message_id: 'e1', attachment_id: 'att-otro.pdf', filename: 'otro.pdf', kind: 'document', mime: 'application/pdf', key: 'gm:personal:e1:1' },
];
r = runCode('Gmail Result', {
  nodes: {
    'Plan Gmail': [plan],
    'List Gmail (personal)': [{ messages: [{ id: 'e1' }] }],
    'Fetch Gmail (personal)': [e1],
    'Attachment Jobs (personal)': attachmentJobs,
    'Fetch Attachment (personal)': [{ size: 10, data: b64url('%PDF-1.4') }, { error: { message: 'gone' } }],
    'List Gmail (valles)': [{ resultSizeEstimate: 0 }],
  },
})[0];
assert.match(r.sections[0], /\[attachment: rubrica\.pdf\] ⟦media:gm:personal:e1:0\|document⟧/);
assert.match(r.sections[0], /\[attachment: otro\.pdf\](?! ⟦)/);
assert.deepEqual(r.media, [{ key: 'gm:personal:e1:0', kind: 'document', filename: 'rubrica.pdf', mime: 'application/pdf', node: 'Fetch Attachment (personal)', index: 0 }]);
assert.match(r.message_index['gmail:personal:t-e1/e1'].text, /⟦media:gm:personal:e1:0\|document⟧/);

// Gmail Documents hands each fetched PDF to the local PDF reader as base64; nothing leaves the machine.
const merged = { gmail_media: [
  { key: 'gm:personal:e1:0', kind: 'document', filename: 'rubrica.pdf', mime: 'application/pdf', node: 'Fetch Attachment (personal)', index: 0 },
  { key: 'gm:personal:e2:0', kind: 'image', filename: 'foto.jpg', mime: 'image/jpeg', node: 'Fetch Attachment (personal)', index: 1 },
  { key: 'gm:personal:e3:0', kind: 'document', filename: 'perdido.pdf', mime: 'application/pdf', node: 'Fetch Attachment (personal)', index: 2 },
] };
const fetchedAttachments = [{ data: b64url('%PDF') }, { data: '-_8' }, { error: { message: 'gone' } }];
r = runCode('Gmail Documents', { nodes: { 'Merge Sources': [merged], 'Fetch Attachment (personal)': fetchedAttachments } });
assert.deepEqual(r, [{ key: 'gm:personal:e1:0', filename: 'rubrica.pdf', mime: 'application/pdf', base64: Buffer.from('%PDF').toString('base64').replace(/=+$/, '') }]);
assert.deepEqual(runCode('Gmail Documents', { nodes: { 'Merge Sources': [{ gmail_media: [] }] } }), [{}]);

// Collect Media sends pictures to the vision model and keeps the PDF text it was given, trimmed.
r = runCode('Collect Media', {
  nodes: {
    'Merge Sources': [merged],
    'Fetch Attachment (personal)': fetchedAttachments,
    'Gmail Documents': [{ key: 'gm:personal:e1:0' }, { key: 'gm:personal:e9:0' }],
    'Read PDF': [{ text: '  Rúbrica\n\nEntrega: 15 de diciembre  ' + 'x'.repeat(5000) }, { error: { message: 'encrypted' } }],
  },
})[0];
assert.deepEqual(r.images, [{ key: 'gm:personal:e2:0', url: 'data:image/jpeg;base64,+/8' }]);
assert.match(r.resolved['gm:personal:e1:0'], /^Rúbrica\n\nEntrega: 15 de diciembre/);
assert.ok(r.resolved['gm:personal:e1:0'].length <= 3001);
assert.equal(r.resolved['gm:personal:e9:0'], undefined);

// Apply Media turns document placeholders into their text, or a plain tag when the document could not be read.
r = runCode('Apply Media', {
  nodes: {
    'Merge Sources': [{ transcript: 'a ⟦media:d1|document⟧ b ⟦media:d2|document⟧', message_index: {}, wa_images: [], tg_media: [], gmail_media: [{ key: 'd1' }, { key: 'd2' }] }],
    'Collect Media': [{ resolved: { d1: 'Rúbrica: entrega el 15 de diciembre' } }],
  },
})[0];
assert.equal(r.transcript, 'a [document: Rúbrica: entrega el 15 de diciembre] b [document not read]');
assert.equal(r.media_requested, 2);
assert.equal(r.gmail_media, undefined);

console.log('attachments ok');
