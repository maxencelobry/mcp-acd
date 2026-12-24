// No network and no real accounting here: a small fake ACD server, reached through the real MCP protocol.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { clientFiles, day, ledgerLines, openItems, possibleDuplicates, split, vatReturns } from '../server/accounting.js';
import { review, scan } from '../server/analysis.js';
import { CATALOG, createClient, readConfig } from '../server/acd.js';
import { createServer } from '../server/index.js';
import { pack } from '../server/compact.js';
import { rulesFromSettings, withRules } from '../server/rules.js';
import './report.test.js';

const reply = (status, data) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const YEARS = [{ DateDebut: '01/01/2025', DateFin: '31/12/2025', Courant: 0 }, { DateDebut: '2026-01-01', DateFin: '2026-12-31', Courant: 1 }];

/** The tables of an answer back into lists of objects, as a reader understands them. */
const unpack = v => {
  if (Array.isArray(v)) return v.map(unpack);
  if (!v || typeof v !== 'object') return v;
  if (!Array.isArray(v.rows) || !(v.columns || v.everyRow)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)]));
  const names = v.columns?.split('|'), value = x => (/^-?\d{1,12}(\.\d+)?$/.test(x) && !/^0\d/.test(x) ? Number(x) : x === 'true' ? true : x === 'false' ? false : x);
  const list = v.rows.map(r => ({ ...v.everyRow, ...(names ? Object.fromEntries(r.split('|').map((x, i) => [names[i], value(x)]).filter(([, x]) => x !== '')) : r) }));
  return names?.[0] === 'line' ? Object.fromEntries(list.map(({ line, ...x }) => [line, x])) : list;
};

/** `answers` overrides a path; every request is kept in `sent`. */
async function start({ env = {}, answers = {} } = {}) {
  const sent = [], ledger = [];
  const fetch = async (url, init) => {
    const u = new URL(url), path = decodeURIComponent(u.pathname.replace('/cnx1/api', '')), body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    sent.push({ method: init.method, path, body, headers: init.headers, url });
    if (answers[path]) return answers[path]({ body, url, n: sent.filter(s => s.path === path).length });
    if (path === '/v1/compta/exercices') return reply(200, YEARS);
    if (path === '/v1/compta/journal') return reply(200, [{ Code: 'AC', Libelle: 'ACHATS', DateBloquage: '2026-01-31T00:00:00' }]);
    if (path === '/v1/compta/comptes/generaux') return reply(200, [{ Code: '60700000', Lib: 'Achats' }, { Code: '44566000', Lib: 'TVA' }]);
    if (path === '/v1/compta/comptes/fournisseurs') return reply(200, [{ Code: 'FDUPONT', Lib: 'Dupont' }]);
    if (path === '/v1/compta/comptes/clients') return reply(200, []);
    if (path.startsWith('/v2/compta/grandlivre/')) return reply(200, ledger.filter(l => l.Cpt >= body.CptDebut && l.Cpt <= body.CptFin && l.DteEcr >= body.DateDebut.slice(0, 10) && l.DteEcr <= body.DateFin.slice(0, 10)));
    if (path === '/v1/compta/ecriture') {
      for (const l of body.LignesEcriture) ledger.push({ LigneEcritureId: ledger.length + 1, Cpt: l.Compte, LibCpt: '', Jnl: body.Journal, DteEcr: `${body.Annee}-${String(body.Mois).padStart(2, '0')}-${String(l.Jour).padStart(2, '0')}`, Piece: l.NumeroPiece, LibEcr: l.Libelle, DebE: l.Debit, CreE: l.Credit, LetN: '' });
      return reply(200, { codeRetour: 1, listeErreurs: [] });
    }
    return reply(200, {});
  };
  const config = readConfig({ ACD_URL: 'https://acd.test/cnx1', ACD_API_KEY: 'k', ACD_WRITE: 'true', ...env });
  const client = new Client({ name: 't', version: '1' }), [x, y] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer(createClient(config, { fetch, sleep: async () => {} })).connect(x), client.connect(y)]);
  const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }), text = r.content[0].text; let data = null; try { data = unpack(JSON.parse(text)); } catch { /* an error message */ } return { error: Boolean(r.isError), text, data }; };
  return { call, sent, ledger, client, writes: () => sent.filter(s => s.path === '/v1/compta/ecriture') };
}
const invoice = (over = {}) => ({ journal: 'AC', date: '2026-03-10', piece: 'F1', label: 'Facture Dupont', lines: [{ account: '60700000', debit: 100 }, { account: '44566000', debit: 20 }, { account: 'FDUPONT', credit: 120 }], ...over });

test('settings: https only, a CNX, an access, and empty optional settings of Claude Desktop', () => {
  assert.throws(() => readConfig({ ACD_URL: 'http://a.fr/cnx', ACD_API_KEY: 'k' }), /https/);
  assert.throws(() => readConfig({ ACD_URL: 'https://a.fr', ACD_API_KEY: 'k' }), /CNX/);
  assert.throws(() => readConfig({ ACD_URL: 'https://a.fr/cnx', ACD_API_KEY: '${user_config.api_key}' }), /No access/);
  assert.equal(readConfig({ ACD_URL: 'https://a.fr/cnx/api/', ACD_API_KEY: 'k' }).base, 'https://a.fr/cnx/api');
  assert.equal(readConfig({ ACD_URL: 'https://a.fr/cnx', ACD_API_KEY: 'k' }).write, false);
});

test('a period is cut by fiscal year, and defaults to the current one', () => {
  const years = [{ start: '2025-01-01', end: '2025-12-31' }, { start: '2026-01-01', end: '2026-12-31', current: true }];
  assert.deepEqual(split(years), [{ from: '2026-01-01', to: '2026-12-31' }]);
  assert.deepEqual(split(years, '2025-12-01', '2026-01-31'), [{ from: '2025-12-01', to: '2025-12-31' }, { from: '2026-01-01', to: '2026-01-31' }]);
  assert.throws(() => split(years, '2020-01-01', '2020-02-01'), /No fiscal year/);
});

test('open invoices: settled letterings leave, partial ones stay, payments take the oldest, opening lines keep their date', () => {
  const l = (o) => ({ account: 'F1', accountName: 'X', date: '2026-01-01', journal: 'AC', piece: '', label: '', debit: 0, credit: 0, lettering: '', dueDates: [], ...o });
  const [p] = openItems([l({ credit: 50, lettering: 'A' }), l({ debit: 50, lettering: 'A' }), l({ credit: 80, lettering: '*B' }), l({ credit: 30, journal: 'AN', label: '15/01/2023 -AC- X' }), l({ debit: 40, date: '2026-02-01' })], 'credit');
  assert.equal(p.open, 70);
  assert.equal(p.invoices.length, 1);
  assert.equal(p.invoices[0].left, 70);
});

test('writing is off by default, for every writing tool', async () => {
  const s = await start({ env: { ACD_WRITE: '' } });
  for (const [name, args] of [['create_entries', { entries: [invoice()] }], ['create_account', { ledger: 'suppliers', code: 'FX', name: 'X' }], ['write_operation', { operation: 'POST /v1/compta/journal', body: {} }]]) {
    const r = await s.call(name, args);
    assert.ok(r.error && /switched off/.test(r.text), name);
  }
  assert.equal(s.sent.filter(x => CATALOG[`${x.method} ${x.path}`]?.write).length, 0);
});

test('an entry is previewed, then written once, then read back', async () => {
  const s = await start(), p = await s.call('create_entries', { entries: [invoice()] });
  assert.match(p.data.status, /PREVIEW/);
  assert.equal(s.writes().length, 0);
  const changed = await s.call('create_entries', { entries: [invoice({ label: 'Autre' })], confirmation: p.data.confirmation });
  assert.ok(changed.error && s.writes().length === 0, 'a code only serves for what was previewed');
  const done = await s.call('create_entries', { entries: [invoice()], confirmation: p.data.confirmation });
  assert.equal(done.data.status, 'WRITTEN');
  assert.equal(done.data.entries[0].foundInLedger, true);
  assert.deepEqual(done.data.entries[0].lineIds, [3]);
  const again = await s.call('create_entries', { entries: [invoice()], confirmation: p.data.confirmation });
  assert.ok(again.error && s.writes().length === 1, 'a code serves once');
  assert.match((await s.call('create_entries', { entries: [invoice()] })).data.warnings[0], /already booked/);
});

test('a wrong entry is refused before anything leaves', async () => {
  const s = await start();
  for (const [over, message] of [
    [{ lines: [{ account: '60700000', debit: 100 }, { account: 'FDUPONT', credit: 99 }] }, /do not balance/],
    [{ lines: [{ account: '99', debit: 1 }, { account: 'FDUPONT', credit: 1 }] }, /does not exist/],
    [{ journal: 'ZZ' }, /journal ZZ does not exist/], [{ date: '2026-01-15' }, /blocked/], [{ date: '2025-06-01' }, /before the current/], [{ date: '2026-02-30' }, /not a date/],
  ]) {
    const r = await s.call('create_entries', { entries: [invoice(over)] });
    assert.ok(r.error, r.text);
    assert.match(r.text, message);
  }
  assert.equal(s.writes().length, 0);
});

test('a write is never sent twice, a read is', async () => {
  const s = await start({ answers: { '/v1/compta/ecriture': () => { throw new Error('cut'); }, '/v1/compta/devise': ({ n }) => (n < 3 ? reply(503, {}) : reply(200, [{ Code: 'E' }])) } });
  const p = await s.call('create_entries', { entries: [invoice()] }), r = await s.call('create_entries', { entries: [invoice()], confirmation: p.data.confirmation });
  assert.ok(r.error);
  assert.match(r.text, /unknown whether/);
  assert.equal(s.writes().length, 1);
  assert.equal((await s.call('read_operation', { operation: 'GET /v1/compta/devise' })).data[0].Code, 'E');
});

test('a refusal inside a 200 answer is a refusal, and the entries already in are counted', async () => {
  const s = await start({ answers: { '/v1/compta/ecriture': ({ n }) => reply(200, { listeErreurs: n === 2 ? [{ Description: 'Compte interdit' }] : [] }) } });
  const entries = [invoice(), invoice({ piece: 'F2' }), invoice({ piece: 'F3' })];
  const p = await s.call('create_entries', { entries }), r = await s.call('create_entries', { entries, confirmation: p.data.confirmation });
  assert.match(r.text, /1 of 3 entries written.*Compte interdit/);
  assert.equal(s.writes().length, 2);
});

test('lettering takes lines that exist, balance and are free', async () => {
  const s = await start();
  const line = (id, d, c, let_ = '') => ({ LigneEcritureId: id, Cpt: 'FDUPONT', Jnl: 'AC', DteEcr: '2026-03-01', Piece: '', LibEcr: '', DebE: d, CreE: c, LetN: let_ });
  s.ledger.push(line(1, 0, 10), line(2, 10, 0), line(3, 5, 0), line(4, 0, 5, 'A'));
  const go = (ids, confirmation) => s.call('letter_lines', { ledger: 'suppliers', account: 'FDUPONT', line_ids: ids, confirmation });
  assert.match((await go([1, 3])).text, /do not balance/);
  assert.match((await go([3, 4])).text, /already lettered/);
  assert.match((await go([1, 9])).text, /Only 1/);
  const p = await go([1, 2]);
  assert.equal((await go([1, 2], p.data.confirmation)).data.lettered, 2);
  assert.deepEqual(s.sent.at(-1).body, { CodesLignesEcriture: [1, 2] });
});

test('only operations of the catalogue leave, and a path parameter cannot climb', async () => {
  const s = await start();
  for (const args of [{ operation: 'POST /v1/authentification/cles-api' }, { operation: 'GET /v1/dossiers/{code}', params: { code: '..' } }, { operation: 'POST /v1/compta/journal' }]) assert.ok((await s.call('read_operation', args)).error);
  for (const code of ['A/../B', 'A\\B', 'A%2FB', 'A?x', 'A#x', 'A;x', ['A'], [['A']], { a: 1 }, 'A\nB']) assert.ok((await s.call('read_operation', { operation: 'GET /v1/dossiers/{code}', params: { code } })).error, JSON.stringify(code));
  for (const x of [[['A']], { a: 1 }, [{ a: 1 }]]) assert.ok((await s.call('read_operation', { operation: 'GET /v1/compta/tiers', query: { codeDossier: x } })).error);
  assert.equal(s.sent.length, 0);
  await s.call('read_operation', { operation: 'GET /v1/dossiers/{code}', params: { code: 'É 1' } });
  assert.ok(s.sent[0].url.endsWith('/v1/dossiers/%C3%89%201'));
  assert.ok(!Object.keys(CATALOG).some(k => /authentification|sessions\/dossier$/.test(k) && CATALOG[k].write));
});

test('a write names one client file only, shows all it sends, and leaves a trace even when it fails', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mcp-acd-')), s = await start({ env: { ACD_FOLDER: folder }, answers: { '/v1/compta/ecriture': ({ n }) => (n === 2 ? reply(400, { Message: 'date refusee' }) : reply(200, { codeRetour: 1 })) } });
  for (const x of [{ params: { code: 'B' } }, { params: { code: 'A' }, query: { CodeDossier: 'B' } }, { params: { code: 'A' }, body: { codeDossier: 'B' } }]) assert.match((await s.call('write_operation', { operation: 'PATCH /v1/dossiers/{code}', dossier: 'A', ...x })).text, /names client file B/);
  const entries = [invoice({ note: 'Une note', invoice: 'FA-9' }), invoice({ piece: 'F2' })], p = await s.call('create_entries', { entries });
  assert.deepEqual([p.data.entries[0].note, p.data.entries[0].invoice], ['Une note', 'FA-9']);
  assert.match((await s.call('create_entries', { entries, confirmation: p.data.confirmation })).text, /1 of 2 entries written/);
  const log = (await readFile(join(folder, 'mcp-acd-writes.jsonl'), 'utf8')).trim().split('\n').map(x => JSON.parse(x));
  assert.deepEqual(log.map(x => x.status), ['started', 'failed']);
  assert.match(log[1].error, /1 of 2/);
});

test('files stay in the exchange folder', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mcp-acd-')), s = await start({ env: { ACD_FOLDER: folder } });
  const args = { operation: 'POST /v1/ged/documents', body: { idArboged: 1 } };
  for (const file of ['../secret.txt', 'C:\\secret.txt', '..', 'absent.pdf']) assert.ok((await s.call('write_operation', { ...args, file })).error, file);
  await writeFile(join(folder, 'a.pdf'), 'one');
  const p = await s.call('write_operation', { ...args, file: 'a.pdf' });
  await writeFile(join(folder, 'a.pdf'), 'two');
  assert.ok((await s.call('write_operation', { ...args, file: 'a.pdf', confirmation: p.data.confirmation })).error, 'the file changed since the preview');
  await writeFile(join(folder, 'a.pdf'), 'one');
  assert.equal((await s.call('write_operation', { ...args, file: 'a.pdf', confirmation: p.data.confirmation })).data.status, 'WRITTEN');
  assert.equal(await s.sent.at(-1).body.get('file').text(), 'one');
  for (let i = 0; i < 2; i++) await s.call('download_file', { source: 'ged', id: 1, save_as: '../../x.pdf' });
  assert.deepEqual((await readdir(folder)).sort(), ['a.pdf', 'mcp-acd-writes.jsonl', 'x (1).pdf', 'x.pdf']);
  assert.match(await readFile(join(folder, 'mcp-acd-writes.jsonl'), 'utf8'), /POST \/v1\/ged\/documents/);
});

test('an API user: the dossier is set before each read, an expired session is renewed, a wrong password is tried once', async () => {
  const env = { ACD_API_KEY: '', ACD_USER: 'u', ACD_PASSWORD: 'p' };
  const s = await start({ env, answers: { '/v1/authentification': ({ n }) => reply(200, { UUID: `S${n}` }), '/v1/compta/devise': ({ n }) => (n === 1 ? reply(401, {}) : reply(200, [])) } });
  assert.match((await s.call('fiscal_years')).text, /Which client file/);
  await s.call('read_operation', { dossier: 'A', operation: 'GET /v1/compta/devise' });
  assert.deepEqual(s.sent.map(x => x.path), ['/v1/authentification', '/v1/sessions/dossier', '/v1/compta/devise', '/v1/authentification', '/v1/sessions/dossier', '/v1/compta/devise']);
  assert.equal(s.sent.at(-1).headers.UUID, 'S2');
  const bad = await start({ env, answers: { '/v1/authentification': () => reply(401, { Message: 'Il vous reste 4 tentatives' }) } });
  for (let i = 0; i < 3; i++) assert.match((await bad.call('fiscal_years', { dossier: 'A' })).text, /refuses this login/);
  assert.equal(bad.sent.length, 1);
  const said = await start({ env, answers: { '/v1/authentification': () => reply(400, { Message: 'Mot de passe incorrect' }) } });
  for (let i = 0; i < 3; i++) assert.match((await said.call('fiscal_years', { dossier: 'A' })).text, /refuses this login/);
  assert.equal(said.sent.length, 1);
  // Overloaded, ACD answers 400 or 429 without a word: the next question must go through.
  const tired = await start({ env, answers: { '/v1/authentification': ({ n }) => (n === 1 ? reply(400, {}) : n === 2 ? reply(429, {}) : reply(200, { UUID: 'S' })), '/v1/compta/devise': () => reply(200, []) } });
  const ask = () => tired.call('read_operation', { dossier: 'A', operation: 'GET /v1/compta/devise' });
  for (let i = 0; i < 2; i++) assert.match((await ask()).text, /not working properly/);
  assert.doesNotMatch((await ask()).text, /not working|refuses/);
});

test('an API user must name the client file: the last one opened may be a colleague’s', async () => {
  const s = await start({ env: { ACD_API_KEY: '', ACD_USER: 'u', ACD_PASSWORD: 'p' }, answers: { '/v1/authentification': () => reply(200, { UUID: 'S' }), '/v1/cabinets': () => reply(200, [{ Code: 'C1' }]) } });
  assert.match((await s.call('read_operation', { operation: 'GET /v1/compta/journal' })).text, /Which client file/);
  assert.match((await s.call('write_operation', { operation: 'POST /v1/compta/tiers', body: {} })).text, /Which client file/);
  assert.equal(s.sent.length, 0);
  assert.deepEqual((await s.call('read_operation', { operation: 'GET /v1/cabinets' })).data, [{ Code: 'C1' }]);
});

test('an impossible date is no date, and a large account does not freeze the server', async () => {
  for (const no of ['2025-13-01', '2025-02-30', '31/02/2025', '0000-00-00', '', null, 'x']) assert.equal(day(no), null, String(no));
  assert.deepEqual([day('29/02/2024'), day('2025-12-31T00:00:00')], ['2024-02-29', '2025-12-31']);
  const started = performance.now(), n = 60_000;
  openItems(Array.from({ length: n }, (_, i) => ({ account: 'CDIVERS', accountName: '', date: '2026-03-01', journal: 'VE', piece: String(i), label: '', debit: 10, credit: 0, lettering: '', dueDates: [] })), 'debit');
  const acd = { call: async op => (/exercices/.test(op) ? [{ DateDebut: '2026-01-01', DateFin: '2026-12-31', Courant: 1 }] : /comptes/.test(op) ? [{ Code: 'F' }] : Array.from({ length: n }, (_, i) => ({ Cpt: 'F', DteEcr: '2026-03-01', Jnl: 'AC', Piece: `p${i}`, CreE: 100 }))) };
  await possibleDuplicates(acd, undefined, {});
  assert.ok(performance.now() - started < 6000, 'copying each group for every line took half a minute');
});

test('a write names one dossier only', async () => {
  const s = await start({ env: { ACD_API_KEY: '', ACD_USER: 'u', ACD_PASSWORD: 'p' }, answers: { '/v1/authentification': () => reply(200, { UUID: 'S' }) } });
  assert.match((await s.call('write_operation', { dossier: 'A', operation: 'POST /v1/compta/tiers', query: { codeDossier: 'B' }, body: {} })).text, /names client file B/);
});

/** A small company: balances and ledgers are both worked out from the same lines, as ACD does. */
const book = (Cpt, DteEcr, DebE, CreE, more = {}) => ({ Cpt, LibCpt: Cpt, Jnl: 'OD', DteEcr, Piece: '', LibEcr: '', DebE, CreE, LetN: '', ...more });
async function company(lines, over = {}) {
  const known = { generaux: l => /^\d/.test(l.Cpt), clients: l => /^C/.test(l.Cpt), fournisseurs: l => /^F/.test(l.Cpt) }, answers = {};
  const inRange = body => l => l.DteEcr >= body.DateDebut.slice(0, 10) && l.DteEcr <= body.DateFin.slice(0, 10) && l.Cpt >= body.CptDebut && l.Cpt <= body.CptFin && (body.RecupererANouveau || l.Jnl !== 'AN');
  for (const [name, mine] of Object.entries(known)) {
    answers[`/v1/compta/comptes/${name}`] = () => reply(200, [...new Set(lines.filter(mine).map(l => l.Cpt))].map(Code => ({ Code })));
    answers[`/v2/compta/grandlivre/${name}`] = ({ body }) => reply(200, lines.filter(mine).filter(inRange(body)));
    answers[`/v1/compta/balance/${name}`] = ({ body }) => { const by = {}; for (const l of lines.filter(mine).filter(inRange(body))) { by[l.Cpt] ??= { Code: l.Cpt, Lib: l.Cpt, Deb: 0, Cre: 0 }; by[l.Cpt].Deb += l.DebE; by[l.Cpt].Cre += l.CreE; } return reply(200, Object.values(by)); };
  }
  answers['/v1/compta/declarations/tva'] = () => reply(200, []);
  answers['/v1/sessions/dossier'] = () => reply(200, { Code: 'A', Nom: 'Société <b>' });
  answers['/v1/compta/exercices'] = () => reply(200, [{ DateDebut: '2024-01-01', DateFin: '2024-12-31' }, { DateDebut: '2025-01-01', DateFin: '2025-12-31', Courant: 1 }]);
  return start({ answers: { ...answers, ...over }, env: { ACD_FOLDER: await mkdtemp(join(tmpdir(), 'mcp-acd-')) } });
}
const months = [...Array(12).keys()].map(m => String(m + 1).padStart(2, '0'));

test('the analysis adds up, compares the same months and stops at the last month booked', async () => {
  const lines = [book('51200000', '2025-01-01', 500, 0, { Jnl: 'AN' }), book('10100000', '2025-01-01', 0, 500, { Jnl: 'AN' })];
  for (const m of months) lines.push(book('70600000', `2024-${m}-10`, 0, 100), book('51200000', `2024-${m}-10`, 100, 0));
  for (const m of months.slice(0, 6)) lines.push(book('70600000', `2025-${m}-10`, 0, 200), book('61300000', `2025-${m}-05`, 50, 0), book('64100000', `2025-${m}-28`, 60, 0), book('66100000', `2025-${m}-28`, 5, 0), book('51200000', `2025-${m}-10`, 85, 0));
  const { data: r } = await (await company(lines)).call('analyse_client'), s = r.incomeStatement;
  assert.deepEqual(r.period, { from: '2025-01-01', to: '2025-06-30' });
  assert.deepEqual(r.comparedWith, { from: '2024-01-01', to: '2024-06-30' });
  assert.deepEqual([s.revenue.now, s.revenue.before, s.revenue.percent], [1200, 600, 100]);
  assert.deepEqual([s.valueAdded.now, s.ebitda.now, s.operatingResult.now, s.netResult.now], [900, 540, 540, 510]);
  assert.equal(s.netResult.now, s.operatingResult.now + s.financialResult.now + s.exceptionalResult.now + s.assetDisposals.now - s.incomeTaxAndProfitSharing.now);
  assert.equal(r.position.cash, 1010);
  assert.equal(r.position.equity, 1010);
  assert.equal(r.months.length, 6);
});

test('the review finds what was planted, and stays quiet on clean books', async () => {
  const clean = [], planted = [];
  for (const m of months) clean.push(book('70600000', `2025-${m}-10`, 0, 1000), book('51200000', `2025-${m}-10`, 1000, 0), book('61300000', `2025-${m}-05`, 300, 0), book('51200000', `2025-${m}-05`, 0, 300));
  const quiet = (await (await company(clean)).call('review_file')).data;
  assert.deepEqual(quiet.findings, []);
  assert.ok(quiet.checksRun.every(c => !/could not/.test(c)));
  planted.push(...clean.filter(l => !(l.Cpt === '61300000' && l.DteEcr.startsWith('2025-04'))), book('47100000', '2025-03-01', 2000, 0), book('45500000', '2025-03-01', 50, 0), book('53100000', '2025-02-01', 0, 40), book('53100000', '2025-02-15', 100, 0),
    book('FDUPONT', '2025-05-02', 0, 120, { Piece: 'X1' }), book('FDUPONT', '2025-05-02', 0, 120, { Piece: 'X1' }));
  const topics = (await (await company(planted)).call('review_file')).data.findings.map(f => f.topic);
  for (const t of ['Suspense accounts not cleared', 'Shareholder current account overdrawn', 'Cash box below zero', 'A month is missing', 'Possible duplicate supplier invoices', 'Supplier invoices over 90 days late']) assert.ok(topics.includes(t), t);
});

test('the month still running is not a missing month', async () => {
  const lines = months.slice(0, 8).flatMap(m => [book('70600000', `2025-${m}-10`, 0, 1000), ...(m === '08' ? [] : [book('61300000', `2025-${m}-28`, 300, 0)])]), s = await company(lines);
  const missing = async date => (await s.call('review_file', { date })).data.findings.some(f => f.topic === 'A month is missing');
  assert.equal(await missing('2025-08-20'), false);
  assert.equal(await missing('2025-08-31'), true);
});

test('the portfolio scan and the client report', async () => {
  const lines = months.flatMap(m => [book('70600000', `2025-${m}-10`, 0, 1000), book('60700000', `2025-${m}-10`, 1500, 0), book('51200000', `2025-${m}-10`, 0, 500)]), s = await company(lines);
  assert.deepEqual((await s.call('scan_portfolio')).data.rows[0].signals, ['negative cash', 'loss']);
  const { data } = await s.call('create_client_report', { points: ['<img src=x onerror=alert(1)>'] }), html = await readFile(data.saved, 'utf8');
  assert.ok(!html.includes('<img') && !html.includes('Société <b>') && html.includes('Société &lt;b&gt;'));
  assert.ok(!/NaN|undefined|Infinity/.test(html));
});

test('answers are compact: tables, chosen fields, no empty values', async () => {
  const s = await company([book('60700000', '2025-03-10', 5, 0), book('60700000', '2025-03-11', 7, 0)]);
  const { data } = await s.call('ledger', { account: '607' });
  assert.deepEqual([data.lines[0].date, data.lines[0].account, data.lines[0].debit], ['2025-03-11', '60700000', 7]);
  assert.deepEqual((await s.call('read_operation', { operation: 'GET /v1/compta/comptes/generaux', fields: ['Code'] })).data, [{ Code: '60700000' }]);
  const many = await start({ answers: { '/v1/compta/devise': () => reply(200, Array.from({ length: 150 }, (_, i) => ({ Code: i, Vide: null }))) } });
  const list = (await many.call('read_operation', { operation: 'GET /v1/compta/devise' })).data;
  assert.deepEqual([list.count, list.list.length, 'Vide' in list.list[0]], [150, 30, false]);
});

test('a table says exactly what the list said, whatever is in the labels', () => {
  const list = [{ d: '2026-01-01', l: 'A|B', n: 0, x: null, s: { a: 1, b: [] } }, { d: '2026-01-02', l: 'two\nlines', n: -1.5, s: { a: 1 } }, { d: '2026-01-03', l: '', n: 3, s: { a: 1 }, t: ['p', 'q'] }], t = pack({ list }).list;
  assert.deepEqual(t, { everyRow: { 's.a': 1 }, columns: 'd|l|n|t', rows: ['2026-01-01|A/B|0|', '2026-01-02|two lines|-1.5|', '2026-01-03||3|p, q'] });
  // Too wide to be read by counting columns, or with lists inside: the names stay beside the values.
  const wide = Array.from({ length: 3 }, (_, i) => Object.fromEntries(Array.from({ length: 14 }, (_, c) => [`c${c}`, `${i}-${c}`])));
  assert.deepEqual(pack(wide), { rows: wide });
  const deep = Array.from({ length: 3 }, (_, i) => ({ i, more: [{ a: i }] }));
  assert.deepEqual(pack(deep), deep);
  assert.deepEqual(pack([{ a: 1 }, { a: 1 }, { a: 1 }]), [{ a: 1 }, { a: 1 }, { a: 1 }], 'how many there are is not lost');
  assert.deepEqual(pack([{ a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }]).everyRow, { a: '0' });
});

test('a ledger cut short still gives every month, and adds up', async () => {
  const { data } = await (await company(months.flatMap(m => Array.from({ length: 10 }, (_, i) => book('60700000', `2025-${m}-${10 + i}`, 10, 0))))).call('ledger', { account: '607' });
  assert.deepEqual([data.count, data.lines.length, data.byMonth.length, data.byMonth.reduce((t, x) => t + x.debit, 0), data.totalDebit], [120, 60, 12, 1200, 1200]);
});

test('a client file opened late by ACD is never read in place of another', async () => {
  const real = AbortSignal.timeout.bind(AbortSignal), at = {};
  AbortSignal.timeout = () => real(150);
  try {
    let sessions = 0, opened = 0;
    const wait = ms => new Promise(r => setTimeout(r, ms)), ok = d => new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } });
    const acd = createClient(readConfig({ ACD_URL: 'https://a.test/c', ACD_USER: 'u', ACD_PASSWORD: 'p' }), { sleep: () => wait(5), fetch: (u, o) => new Promise((yes, no) => {
      o.signal.addEventListener('abort', () => no(o.signal.reason));
      (async () => {
        if (/authent/.test(u)) return ok({ UUID: `u${++sessions}` });
        if (/sessions/.test(u)) { const d = JSON.parse(o.body); if (d === 'A') await wait(++opened === 1 ? 200 : 400); at[o.headers.UUID] = d; return ok({}); }
        await wait(90);
        return ok([{ of: at[o.headers.UUID] }]);
      })().then(yes);
    }) });
    const asked = d => acd.call('GET /v1/compta/journal', { dossier: d });
    const [first, ...others] = await Promise.allSettled([asked('A'), asked('B'), asked('B')]);
    assert.match(first.reason.message, /does not answer/);
    assert.deepEqual(others.map(x => x.value), [[{ of: 'B' }], [{ of: 'B' }]]);
  } finally { AbortSignal.timeout = real; }
});

test('a key answers for its own client file only', async () => {
  const { call } = await start({ answers: { '/v1/sessions/dossier': () => reply(200, { Code: 'MINE', Nom: 'X' }) } });
  assert.match(JSON.stringify(await call('ledger', { dossier: 'SOMEONE-ELSE', account: '512', from: '2026-01-01', to: '2026-01-31' })), /one client file only/);
});

test('engagements belong to one client file, and a lone VAT return counts', async () => {
  const c = createClient(readConfig({ ACD_URL: 'https://acd.test/cnx1', ACD_USER: 'u', ACD_PASSWORD: 'p' }), { fetch: async () => { throw new Error('nothing should leave'); } });
  assert.throws(() => c.mustName('GET /v1/missions'), /Which client file/);
  const years = [{ DateDebut: '2026-01-01', DateFin: '2026-12-31', Courant: 1 }], vat = { Annee: 2026, Mois: 3, APayer: 120 };
  for (const answer of [vat, [vat]]) assert.equal((await vatReturns({ call: async op => (/exercices/.test(op) ? years : answer) }, 'D', {})).returns[0].month, '2026-03');
});

test('a ledger too large for one answer is read month by month, to the same lines', async () => {
  const all = Array.from({ length: 24 }, (_, i) => ({ Cpt: '60700000', DteEcr: `2026-${String(1 + (i >> 1)).padStart(2, '0')}-${i % 2 ? '28' : '01'}`, DebE: i })), asked = [];
  const acd = { call: async (_op, { body }) => { const [from, to] = [body.DateDebut, body.DateFin].map(d => d.slice(0, 10)), l = all.filter(x => x.DteEcr >= from && x.DteEcr <= to); asked.push([from, body.RecupererANouveau]); if (l.length > 2) throw Object.assign(new Error('large'), { tooLarge: true }); return l; } };
  assert.equal((await ledgerLines(acd, 'D', { periods: [{ from: '2026-01-01', to: '2026-12-31' }] })).length, 24);
  assert.deepEqual([asked.length, asked.filter(a => a[1]).map(a => a[0])], [13, ['2026-01-01', '2026-01-01']], 'opening balances once only');
  await assert.rejects(ledgerLines({ call: async () => { throw Object.assign(new Error('large'), { tooLarge: true }); } }, 'D', { periods: [{ from: '2026-01-01', to: '2026-01-31' }] }), /large/);
});

test('a scan short of time gives a shorter page, and says where to go on', async () => {
  const acd = { timeLeft: () => 100, call: async op => (/dossiers/.test(op) ? { Resultats: [1, 2, 3].map(i => ({ Code: `D${i}`, Nom: 'X' })), Pagination: { Total: 3 } } : /exercices/.test(op) ? [{ DateDebut: '2026-01-01', DateFin: '2026-12-31', Courant: 1 }] : []) };
  const first = await scan(acd, {});
  assert.deepEqual([first.rows.length, first.nextOffset, first.scanned], [1, 1, '1 to 1 of 3'.slice(0, 6)]);
  assert.equal((await scan(acd, { offset: 2 })).nextOffset, undefined);
});

test('large or hostile books cost seconds to nobody', async () => {
  const odd = Array.from({ length: 48_000 }, (_, i) => ({ Cpt: i % 2 ? '61300000' : `53${i % 4000}`, DteEcr: `${1900 + (i % 127)}-0${1 + (i % 9)}-10`, DebE: 1 })), began = Date.now();
  await review({ call: async op => (/exercices/.test(op) ? [{ DateDebut: '1900-01-01', DateFin: '2026-12-31', Courant: 1 }] : /grandlivre.generaux/.test(op) ? odd : /balance.generaux/.test(op) ? Array.from({ length: 4000 }, (_, i) => ({ Code: `53${i}`, Deb: 1 })) : []) }, 'D');
  const name = '\u0301\u0327'.repeat(100_000);
  await clientFiles({ call: async () => ({ Resultats: [{ Code: 'D', Nom: name }], Pagination: { Total: 1 } }) }, 'x');
  assert.ok(Date.now() - began < 5000, `${Date.now() - began} ms`);
});

test('the installed version closes what its settings say, for writing too', async () => {
  const rules = rulesFromSettings({ ACD_BLOCKED: 'secret; D2', ACD_CLOSED: 'payroll' }), sent = [], c = withRules({ call: async (op, o) => { sent.push(o.dossier); return []; } }, () => rules);
  for (const dossier of ['SECRET', 'd2']) await assert.rejects(c.call('POST /v1/compta/ecriture', { dossier }), /closed/);
  await assert.rejects(c.call('GET /v1/Paie/Etablissements', { dossier: 'D1' }), /payroll/);
  await c.call('POST /v1/compta/ecriture', { dossier: 'D1' });
  assert.deepEqual(sent, ['D1']);
  assert.throws(() => rulesFromSettings({ ACD_CLOSED: 'paie' }), /payroll/);
  assert.equal(rulesFromSettings({}).payroll && !rulesFromSettings({ ACD_BLOCKED: '${user_config.blocked}' }).blocked.size, true);
});

test('half an answer is an error, never a zero', async () => {
  const sales = [book('70600000', '2025-03-10', 0, 100)];
  for (const odd of [{ Message: 'Service en maintenance' }, null, 'KO', [{ Cpt: '70600000', Code: '70600000', DteEcr: '2025-03-10' }]]) {
    const s = await company(sales, { '/v1/compta/balance/generaux': () => reply(200, odd), '/v2/compta/grandlivre/generaux': () => reply(200, odd) });
    for (const [name, args] of [['key_figures', {}], ['trial_balance', {}], ['ledger', { account: '7' }], ['analyse_client', {}], ['review_file', {}]]) assert.ok((await s.call(name, args)).error, `${name} on ${JSON.stringify(odd)}`);
  }
  const undated = await company(sales, { '/v2/compta/grandlivre/generaux': () => reply(200, [{ ...sales[0], DteEcr: null }]) });
  assert.match((await undated.call('ledger', { account: '7' })).text, /without a date/);
  const vat = await company(sales, { '/v1/compta/declarations/tva': () => reply(200, { Message: 'KO' }) });
  assert.ok((await vat.call('vat_returns')).error);
  // An empty period is a real answer: ACD sends an empty list, or 204.
  const none = await company([], { '/v2/compta/grandlivre/generaux': () => reply(204) });
  assert.equal((await none.call('ledger', { account: '7' })).data.count, 0);
});

test('opening balances: once over two years, and the trial balance says what it holds', async () => {
  const s = await company([book('51200000', '2024-06-01', 300, 0), book('51200000', '2025-01-01', 300, 0, { Jnl: 'AN' }), book('51200000', '2025-05-01', 50, 0)]);
  assert.equal((await s.call('ledger', { account: '512', from: '2024-01-01', to: '2025-12-31' })).data.totalDebit, 350);
  assert.equal((await s.call('ledger', { account: '512', from: '2025-01-01', to: '2025-12-31' })).data.totalDebit, 350);
  assert.match((await s.call('trial_balance')).data.balance, /opening balances included/);
  assert.match((await s.call('trial_balance', { from: '2025-04-01', to: '2025-06-30' })).data.balance, /not the balance on 2025-06-30/);
  const open = await company([book('51200000', '2024-06-01', 300, 0), book('51200000', '2025-05-01', 50, 0)]);
  assert.match((await open.call('trial_balance')).data.balance, /not carried over yet/);
  assert.equal((await open.call('key_figures')).data.years[0].bankAndCash, 350);
});

test('a fall in sales reads as a fall, and both periods are quoted', async () => {
  const s = await company([book('70600000', '2024-03-10', 0, 1000), book('70600000', '2025-03-10', 0, 700), book('60700000', '2024-03-10', 100, 0), book('60700000', '2025-03-10', 150, 0)]);
  const ask = async accounts => (await s.call('compare_periods', { accounts, before: { from: '2024-01-01', to: '2024-12-31' }, after: { from: '2025-01-01', to: '2025-12-31' } })).data;
  const sales = await ask('70'), costs = await ask('6');
  assert.deepEqual([sales.total, sales.accounts[0].change], [{ before: 1000, after: 700, change: -300, percent: -30 }, -300]);
  assert.deepEqual(costs.total, { before: 100, after: 150, change: 50, percent: 50 });
  assert.deepEqual([sales.before[0].from, sales.after[0].to], ['2024-01-01', '2025-12-31']);
});

test('what was paid after a year still open is paid, and an empty third-party ledger is not "nothing owed"', async () => {
  const now = new Date().toISOString().slice(0, 10), y = Number(now.slice(0, 4)), exercices = () => reply(200, [{ DateDebut: `${y - 1}-01-01`, DateFin: `${y - 1}-12-31`, Courant: 1 }, { DateDebut: `${y}-01-01`, DateFin: `${y}-12-31` }]);
  const paid = await company([book('CDURAND', `${y - 1}-12-01`, 120, 0), book('CDURAND', `${y}-01-01`, 0, 120)], { '/v1/compta/exercices': exercices });
  const o = (await paid.call('open_invoices', { ledger: 'customers' })).data;
  assert.deepEqual([o.asOf, o.totalOpen], [now, 0]);
  const single = await company([book('41100000', '2025-03-01', 900, 0)]);
  assert.match((await single.call('open_invoices', { ledger: 'customers' })).data.warning, /411 holds 900/);
  assert.equal((await (await company([book('41100000', '2025-03-01', 900, 0), book('CDURAND', '2025-03-01', 900, 0)])).call('open_invoices', { ledger: 'customers' })).data.warning, undefined);
});

test('billed: credit notes come off, a cheque sent back is no sale', async () => {
  const ve = { Jnl: 'VE' }, bq = { Jnl: 'BQ' };
  const s = await company([book('70600000', '2025-03-10', 0, 1000, ve), book('CDURAND', '2025-03-10', 1200, 0, ve), book('70600000', '2025-04-10', 200, 0, ve), book('CDURAND', '2025-04-10', 0, 240, ve),
    book('51200000', '2025-05-02', 960, 0, bq), book('CDURAND', '2025-05-02', 0, 960, bq), book('51200000', '2025-05-20', 0, 960, bq), book('CDURAND', '2025-05-20', 960, 0, bq)]);
  assert.deepEqual((await s.call('analyse_client')).data.customers, { invoicedToNamedCustomers: 960, top: [{ name: 'CDURAND', billed: 960, share: 100 }] });
});

test('a search forgives accents, apostrophes and small letters, and says when it found nothing', async () => {
  const s = await company([book('FDUPONT', '2025-03-10', 0, 10, { LibEcr: 'Réparation de l’étuve' }), book('60700000', '2025-03-10', 10, 0)]);
  assert.equal((await s.call('ledger', { ledger: 'suppliers', account: 'fdupont', contains: "REPARATION DE L'ETUVE" })).data.count, 1);
  assert.match((await s.call('ledger', { account: '401' })).data.note, /own ledger/);
});

test('an unread check is named, and one odd client file does not hide the others', async () => {
  const lines = months.map(m => book('70600000', `2025-${m}-10`, 0, 1000));
  const r = (await (await company(lines, { '/v1/compta/declarations/tva': () => reply(200, { Message: 'KO' }) })).call('review_file')).data;
  assert.ok(r.summary.checksFailed === 1 && /^VAT returns/.test(r.notChecked[0]) && !r.checksRun.includes('VAT returns'));
  const users = { call: async (op, { dossier } = {}) => {
    if (op === 'GET /v2/dossiers') return { Resultats: [{ Code: 'A', Nom: 'A' }, { Code: 'B', Nom: 'B' }], Pagination: { Total: 2 } };
    if (/exercices/.test(op)) return dossier === 'A' ? 'KO' : [{ DateDebut: '2025-01-01', DateFin: '2025-12-31', Courant: 1 }];
    return [];
  } };
  const { rows } = await scan(users, {});
  assert.equal(rows.length, 2);
  assert.ok(rows.find(x => x.code === 'A').unread && !rows.find(x => x.code === 'B').unread);
});

test('ACD out of order is not a client file that does not exist, and an empty export is not saved', async () => {
  const s = await start({ env: { ACD_API_KEY: '', ACD_USER: 'u', ACD_PASSWORD: 'p' }, answers: { '/v1/authentification': () => reply(200, { UUID: 'S' }), '/v1/sessions/dossier': () => reply(500, {}) } });
  const r = await s.call('fiscal_years', { dossier: 'A' });
  assert.ok(r.error && !/not found/.test(r.text), r.text);
  const fec = await company([], { '/v1/compta/fec': () => reply(200, { Message: 'KO' }) });
  assert.match((await fec.call('export_fec')).text, /nothing was saved/);
});
