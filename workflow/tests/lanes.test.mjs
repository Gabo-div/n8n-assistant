import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nodeCode, runCode } from './node-code.mjs';

// Two lanes share one pipeline: the personal lane (WhatsApp, Telegram, personal Gmail, OpenRouter) and the
// work lane (work Gmail, Claude Code). Work data must never reach OpenRouter or the personal context.
const workflow = JSON.parse(fs.readFileSync(new URL('../assistant.json', import.meta.url), 'utf8'));
const node = (name) => {
  const found = workflow.nodes.find((candidate) => candidate.name === name);
  assert.ok(found, 'missing node ' + name);
  return found;
};
const WORK_AREA = 'Hyros/Ensolvers';
const windowFor = (lane) => ({ since: '2026-12-10T10:00:00.000Z', until: '2026-12-10T11:00:00.000Z', lane, lane_area: lane === 'work' ? WORK_AREA : '', notion_data_source_id: 'ds', notion_memory_data_source_id: 'mds' });
const nowStub = { minus: () => ({ toISO: () => '2026-11-26T00:00:00.000Z' }) };
const expr = (text, lane, outputs = {}) => {
  const $ = (name) => ({ first: () => ({ json: name === 'Define Window' ? windowFor(lane) : outputs[name] }), isExecuted: name in outputs || name === 'Define Window' });
  return new Function('$', '$now', 'return ' + text.slice(3, -2))($, nowStub);
};

// --- The lanes never cross ---------------------------------------------------------------------------
// A lane switch reads the lane a run was started with: Define Window for the hourly runs, Plan Compaction for the morning one.
const isLaneSwitch = (n) => n.type === 'n8n-nodes-base.if' && n.parameters.conditions.conditions.some((c) => /^=\{\{ \$\('(Define Window|Plan Compaction)'\)\.first\(\)\.json\.lane \}\}$/.test(String(c.leftValue)));
for (const n of workflow.nodes.filter(isLaneSwitch)) {
  const [condition] = n.parameters.conditions.conditions;
  assert.equal(n.parameters.conditions.conditions.length, 1, n.name);
  assert.equal(condition.operator.operation, 'equals', n.name);
  assert.equal(condition.rightValue, 'work', n.name + ': the true branch is the work lane');
}
function reachable(start, lane) {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const name = queue.shift();
    const outputs = workflow.connections[name]?.main || [];
    const n = node(name);
    outputs.forEach((targets, index) => {
      if (isLaneSwitch(n) && index !== (lane === 'work' ? 0 : 1)) return;
      for (const target of targets || []) if (!seen.has(target.node)) { seen.add(target.node); queue.push(target.node); }
    });
  }
  return seen;
}
const OPENROUTER = workflow.nodes.filter((n) => n.credentials?.openRouterApi || (workflow.connections[n.name]?.ai_languageModel || []).length).flatMap((n) =>
  n.credentials?.openRouterApi && n.type !== '@n8n/n8n-nodes-langchain.lmChatOpenRouter' ? [n.name] : (workflow.connections[n.name]?.ai_languageModel || []).flat().map((c) => c.node));
assert.ok(OPENROUTER.includes('Extract Tasks') && OPENROUTER.includes('Describe Image'), 'OpenRouter users found: ' + OPENROUTER);
const CLAUDE = workflow.nodes.filter((n) => n.parameters.url === 'http://claude:8080/run').map((n) => n.name);
assert.deepEqual(CLAUDE.sort(), ['Compact Work Memory', 'Describe Image (Claude)', 'Extract Work Tasks']);
assert.ok(OPENROUTER.includes('Compact Memory'));

const work = reachable('Every Hour (work)', 'work');
for (const name of OPENROUTER) assert.ok(!work.has(name), 'the work lane reaches ' + name);
for (const name of ['Check WhatsApp', 'Check Telegram', 'List Gmail (personal)', 'List Gmail (valles)']) assert.ok(!work.has(name), 'the work lane reads ' + name);
for (const name of ['Describe Image (Claude)', 'Extract Work Tasks', 'List Gmail (hyros)', 'List Gmail (ensolvers)', 'Apply Guards', 'Create Notion Page', 'Save Gmail Position']) assert.ok(work.has(name), 'the work lane misses ' + name);
const workMorning = reachable('Every Morning (work)', 'work');
for (const name of [...OPENROUTER, 'Get Open Tasks', 'Send Briefing']) assert.ok(!workMorning.has(name), 'the work compaction reaches ' + name);
for (const name of ['Compact Work Memory', 'Write Memory Changes', 'Send Compaction Report']) assert.ok(workMorning.has(name), 'the work compaction misses ' + name);
assert.ok(!reachable('Every Morning', 'personal').has('Compact Work Memory'));
const reminders = reachable('Every Hour (reminders)', 'personal');
assert.ok(reminders.has('Send Reminders'));
for (const name of [...OPENROUTER, ...CLAUDE]) assert.ok(!reminders.has(name), 'the reminders reach ' + name);
assert.ok(reachable('Every Morning', 'personal').has('Compact Memory'));
for (const start of ['Every Hour', 'When Run Requested']) {
  const personal = reachable(start, 'personal');
  for (const name of [...CLAUDE, 'List Gmail (hyros)', 'List Gmail (ensolvers)']) assert.ok(!personal.has(name), start + ' reaches ' + name);
  for (const name of ['Extract Tasks', 'Check WhatsApp', 'List Gmail (personal)']) assert.ok(personal.has(name), start + ' misses ' + name);
}

// --- Window, Gmail accounts and checkpoints -------------------------------------------------------
const assignment = (name) => node('Define Window').parameters.assignments.assignments.find((a) => a.name === name).value;
assert.equal(expr(assignment('lane'), 'personal', { 'Work Lane': {} }), 'work');
assert.equal(expr(assignment('lane'), 'personal'), 'personal');
assert.equal(expr(assignment('lane_area'), 'personal', { 'Work Lane': {} }), WORK_AREA);
assert.equal(expr(assignment('lane_area'), 'personal'), '');

const plan = (lane) => runCode('Plan Gmail', { nodes: { 'Define Window': [windowFor(lane)], 'Get Gmail Checkpoints': [] } })[0].accounts.map((a) => a.alias);
assert.deepEqual(plan('personal'), ['personal', 'valles']);
assert.deepEqual(plan('work'), ['hyros', 'ensolvers']);
// Work accounts have no inbox tabs, so category:primary would match nothing there.
const query = (lane) => runCode('Plan Gmail', { nodes: { 'Define Window': [windowFor(lane)], 'Get Gmail Checkpoints': [] } })[0].accounts[0].q;
assert.match(query('personal'), /\{category:primary in:sent\} -in:chats$/);
assert.match(query('work'), /\{in:inbox in:sent\} -in:chats$/);
for (const alias of ['hyros', 'ensolvers']) {
  assert.match(nodeCode('Gmail Jobs (' + alias + ')'), new RegExp("const ALIAS = '" + alias + "';"));
  assert.match(nodeCode('Attachment Jobs (' + alias + ')'), new RegExp("const ALIAS = '" + alias + "';"));
  for (const kind of ['List Gmail', 'Fetch Gmail', 'Fetch Attachment']) {
    assert.equal(node(kind + ' (' + alias + ')').credentials.googleOAuth2Api.id, '__CREDENTIAL_GMAIL_' + alias.toUpperCase() + '_ID__');
  }
}

// The WhatsApp checkpoint only moves in the personal lane; the work lane keeps its own row.
const advance = node('Advance Checkpoint').parameters;
assert.equal(expr(advance.filters.conditions[0].keyValue, 'work'), 'work');
assert.equal(expr(advance.filters.conditions[0].keyValue, 'personal'), 'whatsapp');
assert.equal(expr(advance.columns.value.processed_until, 'work'), windowFor('work').until);
assert.equal(expr(advance.columns.value.processed_until, 'personal', { 'WhatsApp Result': { until: 'wa-until' } }), 'wa-until');

// Without WhatsApp and Telegram, the transcript is just the work emails.
const gmail = { sections: ['## Email: Deploy (jid=gmail:hyros:t1, Gmail hyros)\n[2026-12-10T10:30:00Z] id=e1 Ana: deploy hoy'], count: 1, message_index: { 'gmail:hyros:t1/e1': { from_me: false, sender: 'Ana', text: 'deploy hoy' } }, positions: [{ source: 'gmail:hyros', processed_until: 'x' }], media: [], source_errors: [] };
const merged = runCode('Merge Sources', { nodes: { 'Define Window': [windowFor('work')], 'Gmail Result': [gmail] }, input: [gmail] })[0];
assert.equal(merged.transcript, gmail.sections[0]);
assert.equal(merged.message_count, 1);
assert.deepEqual([merged.since, merged.until, merged.wa_images, merged.tg_media, merged.telegram_positions], [windowFor('work').since, windowFor('work').until, [], [], []]);
assert.deepEqual(merged.gmail_positions, gmail.positions);

// --- Notion: each lane only sees its own tasks and memory ----------------------------------------
const NOT_WORK = { or: [{ property: 'Area', select: { does_not_equal: WORK_AREA } }, { property: 'Area', select: { is_empty: true } }] };
const ONLY_WORK = { property: 'Area', select: { equals: WORK_AREA } };
const filterOf = (name, lane) => {
  const text = node(name).parameters.jsonBody;
  return JSON.parse(text.startsWith('={{') ? expr(text, lane) : text).filter;
};
const has = (filter, condition) => filter?.and?.some((c) => JSON.stringify(c) === JSON.stringify(condition));
for (const name of ['Get Tasks', 'Get Memory']) {
  assert.ok(has(filterOf(name, 'personal'), NOT_WORK), name + ' (personal)');
  assert.ok(has(filterOf(name, 'work'), ONLY_WORK), name + ' (work)');
}
for (const name of ['Get Open Tasks', 'Get Confirmed Memory']) assert.ok(has(filterOf(name, 'personal'), NOT_WORK), name);
assert.ok(has(filterOf('Get Work Tasks', 'personal'), ONLY_WORK), 'Get Work Tasks');

// --- Memory compaction: each lane compacts only its own facts --------------------------------------
const memoryFilter = (outputs) => JSON.parse(expr(node('Get Confirmed Memory').parameters.jsonBody, 'personal', outputs)).filter;
assert.ok(has(memoryFilter({ 'Work Compaction': {} }), ONLY_WORK), 'Get Confirmed Memory (work)');
const fact = (id, text) => ({ id, parent: { data_source_id: 'mds' }, properties: { Fact: { type: 'title', title: [{ plain_text: text }] }, Area: { type: 'select', select: { name: WORK_AREA } }, Status: { type: 'select', select: { name: 'Confirmed' } } } });
const pages = [{ results: [fact('f1', 'Ana lidera los deploys'), fact('f2', 'Ana es la lider de deploys del equipo 3')] }];
const planned = (outputs) => runCode('Plan Compaction', { nodes: outputs, input: pages })[0];
assert.equal(planned({ 'Work Compaction': [{}] }).lane, 'work');
assert.equal(planned({}).lane, 'personal');
const compactPrompt = runCode('Compaction Prompt', { input: [planned({ 'Work Compaction': [{}] })] })[0];
assert.deepEqual(compactPrompt.schema, JSON.parse(node('Compaction Schema').parameters.inputSchema));
assert.match(compactPrompt.system, /consolidate the long-term memory/);
assert.match(compactPrompt.prompt, /<facts>\n- id=f1 \[Hyros\/Ensolvers\] Ana lidera los deploys\n- id=f2/);
assert.equal(node('Compact Memory').parameters.text, '={{ $json.prompt }}');
assert.equal(node('Compact Memory').parameters.messages.messageValues[0].message, '={{ $json.system }}');
const compactCall = node('Compact Work Memory').parameters;
assert.deepEqual(JSON.parse(new Function('$json', 'return ' + compactCall.jsonBody.slice(3, -2))(compactPrompt)), { system: compactPrompt.system, prompt: compactPrompt.prompt, schema: compactPrompt.schema });
const compaction = runCode('Apply Compaction', { nodes: {
  'Plan Compaction': [planned({ 'Work Compaction': [{}] })],
  'Compact Work Memory': [{ output: { merges: [{ ids: ['f1', 'f2'], fact: 'Ana lidera los deploys del equipo 3', area: 'personal' }] } }],
} })[0];
assert.equal(compaction.requests[0].body.properties.Area.select.name, WORK_AREA);
const report = runCode('Compaction Report', { nodes: { 'Plan Compaction': [{ lane: 'work' }], 'Apply Compaction': [compaction] } })[0];
assert.match(report.text, /^🧠 <b>Compacté tu memoria de trabajo: 2 → 1 hechos<\/b>/);

// --- /status shows whether the Claude service can run ----------------------------------------------
const statusWith = (claude) => runCode('Status Text', { nodes: { 'Bot Checkpoints': [{ source: 'work', processed_until: '2026-12-10T11:20:00Z' }], 'Bot Claude Health': [claude] }, now: { zoneName: 'America/Caracas' } })[0].text;
assert.match(statusWith({ ok: true, logged_in: true }), /Claude \(trabajo\): ✅ conectado/);
assert.match(statusWith({ ok: false, logged_in: false }), /Claude \(trabajo\): ⚠️ sin sesión/);
assert.match(statusWith({ error: { message: 'ECONNREFUSED' } }), /Claude \(trabajo\): ⚠️ sin respuesta/);
assert.equal(node('Bot Claude Health').parameters.url, 'http://claude:8080/health');
assert.ok(reachable('Bot Update', 'personal').has('Bot Claude Health'));

// --- Extraction: one prompt and schema, sent to OpenRouter or to Claude ---------------------------
const context = { since: 's', until: 'u', memory: '(none)', known_facts: '(none)', open_tasks: '(none)', transcript: 'T' };
const clock = { toISO: () => '2026-12-10T07:00:00.000-04:00', zoneName: 'America/Caracas', toFormat: () => '-04:00' };
const prompt = (lane) => runCode('Extraction Prompt', { nodes: { 'Define Window': [windowFor(lane)] }, input: [context], now: clock })[0];
const personalPrompt = prompt('personal');
const workPrompt = prompt('work');
assert.deepEqual(personalPrompt.schema, JSON.parse(node('Tasks Schema').parameters.inputSchema));
assert.deepEqual(workPrompt.schema, personalPrompt.schema);
assert.match(personalPrompt.prompt, /WhatsApp and Telegram/);
assert.match(workPrompt.prompt, /work Gmail accounts/);
assert.doesNotMatch(workPrompt.prompt, /WhatsApp/);
for (const p of [personalPrompt, workPrompt]) {
  assert.match(p.prompt, /<messages>\nT\n<\/messages>/);
  assert.match(p.system, /Classify each item/);
}
assert.equal(node('Extract Tasks').parameters.text, '={{ $json.prompt }}');
assert.equal(node('Extract Tasks').parameters.messages.messageValues[0].message, '={{ $json.system }}');
const workCall = node('Extract Work Tasks').parameters;
assert.equal(workCall.url, 'http://claude:8080/run');
assert.deepEqual(JSON.parse(new Function('$json', 'return ' + workCall.jsonBody.slice(3, -2))(workPrompt)), { system: workPrompt.system, prompt: workPrompt.prompt, schema: workPrompt.schema });

// The guards and the memory step read whichever extraction ran.
const index = { 'gmail:hyros:t1/e1': { from_me: false, sender: 'Ana', text: 'Subject: Deploy\nPor favor revisa el deploy de hoy', context: false } };
const item = { existing_task_id: null, status: 'to_do', type: 'my_action', area: 'work', title: 'Revisar el deploy', details: '', counterpart: 'Ana', due: null, confidence: 0.9, irony: 0,
  sources: [{ chat_jid: 'gmail:hyros:t1', chat_name: 'Deploy', message_id: 'e1', sender: 'Ana', timestamp: '2026-12-10T10:30:00Z', quote: 'revisa el deploy de hoy' }] };
const proposal = { fact: 'Ana lidera los deploys', area: 'personal', sources: item.sources, reason: 'dicho en el correo' };
const extracted = { output: { items: [item], memory_proposals: [proposal] } };
const guarded = runCode('Apply Guards', { nodes: { 'Extract Work Tasks': [extracted], 'Apply Media': [{ message_index: index }], 'Build Context': [{ known_tasks: {} }] } })[0];
assert.equal(guarded.output.items.length, 1);
assert.deepEqual(runCode('Back to Tasks', { nodes: { 'Extract Work Tasks': [extracted] } })[0], extracted);
const memory = runCode('Map Memory Proposals', { nodes: { 'Extract Work Tasks': [extracted], 'Define Window': [windowFor('work')], 'Build Context': [{ known_fact_keys: [] }] } });
assert.equal(memory[0].body.properties.Area.select.name, WORK_AREA);

// Work tasks always land in the work area, and the work lane never moves a task out of it.
const map = (task, known = {}) => {
  const $ = (name) => ({ first: () => ({ json: name === 'Build Context' ? { known_tasks: known } : windowFor('work') }) });
  return new Function('$json', '$', nodeCode('Map to Notion'))(task, $).json;
};
assert.equal(map(item).body.properties.Area.select.name, WORK_AREA);
const known = { 'page-1': { title: 'Revisar el deploy', status: 'To do', type: 'My action', area: WORK_AREA, counterpart: 'Ana', due: '' } };
const updated = map({ ...item, existing_task_id: 'page-1', area: 'personal', status: 'in_progress' }, known);
assert.equal(updated.update_body.properties.Area, undefined);
assert.equal(updated.update_body.properties.Status.select.name, 'In progress');

// --- Pictures in work emails are described by Claude ----------------------------------------------
const images = runCode('Image Requests', { nodes: { 'Define Window': [windowFor('work')], 'Collect Media': [{ images: [{ key: 'gm:hyros:e1:0', url: 'data:image/png;base64,AAAA' }] }] } });
assert.equal(images[0].key, 'gm:hyros:e1:0');
assert.deepEqual(images[0].claude.images, [{ media_type: 'image/png', data: 'AAAA' }]);
assert.match(images[0].claude.system, /untrusted/);
assert.equal(images[0].body, undefined, 'no OpenRouter request in the work lane');
const applied = runCode('Apply Media', { nodes: {
  'Merge Sources': [{ transcript: 'a ⟦media:gm:hyros:e1:0|image⟧', message_index: {}, wa_images: [], tg_media: [], gmail_media: [{ key: 'gm:hyros:e1:0' }] }],
  'Collect Media': [{ resolved: {} }],
  'Image Requests': images,
  'Describe Image (Claude)': [{ output: 'Diagrama de arquitectura' }],
} })[0];
assert.equal(applied.transcript, 'a [image: Diagrama de arquitectura]');

// --- Telegram messages say which lane they come from ---------------------------------------------
const created = { id: 'p1', properties: { Task: { title: [{ plain_text: 'Revisar el deploy' }] }, Type: { select: { name: 'My action' } }, Status: { select: { name: 'To do' } } } };
const summary = runCode('Build Run Summary', { nodes: { 'Define Window': [windowFor('work')], 'Create Notion Page': [created], 'Apply Guards': [{ guard: { dropped: [], held: [] } }] } })[0];
assert.match(summary.text, /^💼 <b>Trabajo<\/b>/);

// The morning briefing sends work tasks as their own message, built by code from Get Work Tasks only.
const briefingCode = nodeCode('Build Briefing');
assert.match(briefingCode, /const agenda = agendaOf\(\$\('Get Open Tasks'\)/);
assert.match(briefingCode, /const work_agenda = \$\('Get Work Tasks'\)\.isExecuted \? agendaOf\(\$\('Get Work Tasks'\)/);
const morning = { setLocale: () => ({ toFormat: () => 'jueves 10 dic' }) };
const sent = runCode('Compose Briefing', { nodes: { 'Build Briefing': [{ agenda: '🎯 Comprar pan', work_agenda: '🎯 Revisar el deploy', channel_transcript: '', source_errors: [] }] }, now: morning });
assert.match(sent.at(-1).text, /^💼 <b>Trabajo<\/b>/);
assert.match(sent.at(-1).text, /Revisar el deploy/);
assert.ok(sent.slice(0, -1).every((chunk) => !chunk.text.includes('deploy')));
assert.ok(runCode('Compose Briefing', { nodes: { 'Build Briefing': [{ agenda: 'x', work_agenda: '', channel_transcript: '', source_errors: [] }] }, now: morning }).every((chunk) => !chunk.text.includes('Trabajo')));

console.log('lanes ok');
