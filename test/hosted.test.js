// The server shared by several firms: who comes in, whose books they see, and where the server may go.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { createServer as createNode, request as plain } from 'node:http';
import { createServer as createTcp } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { hostedAccess, isPublicAddress, mayGoBackTo, newCode, newFirm, publicFetch, publicLookup, readFirms, readHostedConfig } from '../server/hosted.js';
import { createHttpApp, sealer, sender } from '../server/http.js';
import { createServer } from '../server/index.js';

const BACK = 'https://claude.ai/api/mcp/auth_callback', SECRET = 's'.repeat(48), codeA = newCode(), codeB = newCode(), a = newFirm('Cabinet A', codeA), b = newFirm('Cabinet B', codeB);
const verifier = 'v'.repeat(50), challenge = createHash('sha256').update(verifier).digest('base64url');
let http, url, dir, file, seen = [];

// Two ACD servers, each with its own key and its own client file.
const books = { 'https://a.test': ['key-a', 'DOSSIER A'], 'https://b.test': ['key-b', 'DOSSIER B'] };
const send = async (u, { headers, body, method }) => {
  const { origin, pathname } = new URL(u), [key, name] = books[origin] ?? [], json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  seen.push(`${method} ${origin}${pathname}`);
  if (!key) throw new Error('unreachable');
  if (pathname.endsWith('/v1/authentification')) return JSON.parse(body).MotDePasse === 'good' ? json({ UUID: 'u' }) : json({ Message: 'non' }, 401);
  if (headers['X-API-KEY'] !== key && headers.UUID !== 'u') return json({ Message: 'Clef API invalide.' }, 401);
  if (/exercices/.test(pathname)) return json([{ DateDebut: '2026-01-01', DateFin: '2026-12-31', Courant: 1 }]);
  if (/fec/.test(pathname)) return json(name);
  if (/v2\/dossiers/.test(pathname)) return json({ Resultats: [{ Code: 'D', Nom: name }], Pagination: { Total: 1 } });
  return json({ Code: 'D', Nom: name });
};
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mcp-acd-hosted-'));
  file = join(dir, 'firms.json');
  await writeFile(file, JSON.stringify([a, b]));
  let app;
  http = createNode((q, r) => app(q, r));
  await new Promise(done => http.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${http.address().port}`;
  const config = readHostedConfig({ ACD_SECRET: SECRET, ACD_PUBLIC_URL: url, ACD_FIRMS: file });
  app = createHttpApp(config, { access: hostedAccess(config, { send, patience: 3000 }), createServer });
});
after(() => http.close());

const form = (o, ip = '1.1.1.1') => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip }, body: new URLSearchParams(o), redirect: 'manual' });
const register = async (uri = BACK) => { const r = await fetch(`${url}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [uri], client_name: 'Claude', token_endpoint_auth_method: 'none' }) }); return { status: r.status, ...await r.json() }; };
const opened = async client => (await fetch(`${url}/authorize?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: BACK, code_challenge: challenge, code_challenge_method: 'S256', state: 's' })}`)).text();
const requestIn = html => /name="request" value="([^"]+)"/.exec(html)[1];
const approve = async (client, typed, ip) => fetch(`${url}/approve`, form({ request: requestIn(await opened(client)), way: 'key', ...typed }, ip));
const tokensFor = async typed => {
  const client = await register(), back = new URL((await approve(client, typed)).headers.get('location'));
  assert.equal(back.searchParams.get('iss'), url);
  return { client, ...await (await fetch(`${url}/token`, form({ grant_type: 'authorization_code', client_id: client.client_id, code: back.searchParams.get('code'), code_verifier: verifier, redirect_uri: BACK }))).json() };
};
const connect = async token => { const c = new Client({ name: 't', version: '1' }); await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } })); return c; };
const ask = async (c, name, args = {}) => (await c.callTool({ name, arguments: args })).content[0].text;
const A = { code: codeA, url: 'https://a.test/cnx1/page?x=1', key: 'key-a' }, B = { code: codeB, url: 'https://b.test/cnx', key: 'key-b' };

test('two firms side by side each see their own books, and only read', async () => {
  const [ta, tb] = await Promise.all([tokensFor(A), tokensFor(B)]), [ca, cb] = await Promise.all([connect(ta.access_token), connect(tb.access_token)]);
  const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(i % 2 ? ca : cb, 'list_client_files')));
  answers.forEach((t, i) => assert.ok(t.includes(i % 2 ? 'DOSSIER A' : 'DOSSIER B') && !t.includes(i % 2 ? 'DOSSIER B' : 'DOSSIER A')));
  const { tools } = await ca.listTools();
  assert.ok(tools.length > 12 && tools.every(t => t.annotations.readOnlyHint));
  assert.match(await ask(ca, 'read_operation', { operation: 'POST /v1/compta/ecriture' }), /writes|Not an operation/);
  assert.ok(!/"write":true/.test(await ask(ca, 'search_operations', { search: 'ecriture', kind: 'write' })));
  await ca.close(); await cb.close();
});

test('no secret is readable in what is handed out, nor written on the disk', async () => {
  const t = await tokensFor(A), plain = [t.access_token, t.refresh_token].map(x => Buffer.from(x, 'base64url').toString('latin1')).join();
  for (const s of ['key-a', 'a.test', a.id]) assert.ok(!plain.includes(s));
  const c = await connect(t.access_token), r = JSON.parse(await ask(c, 'export_fec'));
  const got = await fetch(r.download);
  assert.match(got.headers.get('content-disposition'), /attachment/);
  assert.match(await got.text(), /DOSSIER A/);
  assert.equal((await fetch(`${url}/files/guess`)).status, 404);
  assert.deepEqual(await readdir(dir), ['firms.json']);
  await c.close();
});

test('a wrong code reaches no ACD server, a wrong key is explained, and secrets are not sent back to the page', async () => {
  const client = await register();
  seen = [];
  const no = await approve(client, { ...A, code: 'AAAAA-AAAAA-AAAAA' }, '2.2.2.2');
  assert.equal(no.status, 401);
  assert.match(await no.text(), /pas reconnu/);
  assert.deepEqual(seen, []);
  const bad = await approve(client, { ...A, key: 'secret-typed' }, '2.2.2.2'), html = await bad.text();
  assert.equal(bad.status, 401);
  assert.ok(/refuse cette clé/.test(html) && !html.includes('secret-typed') && html.includes('a.test'));
  assert.match(await (await approve(client, { ...A, url: 'https://nowhere.test/cnx' }, '3.3.3.3')).text(), /ne répond pas/);
  assert.match(await (await approve(client, { ...A, url: 'http://a.test' }, '3.3.3.3')).text(), /pas complète/);
  assert.match(await (await approve(client, { ...A, url: '"><script>x' }, '3.3.3.3')).text(), /&quot;&gt;&lt;script&gt;/);
  assert.match(await (await approve(client, { ...A, way: 'user', user: 'u', password: 'bad' }, '3.3.3.3')).text(), /mot de passe/);
  assert.equal((await approve(client, { ...A, way: 'user', user: 'u', password: 'good' }, '3.3.3.3')).status, 302);
});

test('ten failures close the page to an address, not to the others', async () => {
  const client = await register();
  for (let i = 0; i < 10; i++) await approve(client, { ...A, code: 'NO' }, '4.4.4.4');
  assert.equal((await approve(client, A, '4.4.4.4')).status, 429);
  assert.equal((await approve(client, A, '5.5.5.5')).status, 302);
});

test('a success does not wipe the failures before it, and an IPv6 subscriber counts as one', async () => {
  const client = await register();
  for (let i = 0; i < 9; i++) await approve(client, { ...A, code: 'NO' }, `2001:db8:0:1::${i}`);
  assert.equal((await approve(client, A, '2001:db8:0:1:5::1')).status, 302);
  assert.equal((await approve(client, { ...A, code: 'NO' }, '2001:db8:0:1:6::1')).status, 401);
  assert.equal((await approve(client, A, '2001:db8:0:1:7::1')).status, 429);
  assert.equal((await approve(client, A, '2001:db8:0:2::1')).status, 302);
  assert.deepEqual([sender('1.2.3.4'), sender('::ffff:1.2.3.4'), sender('2001:db8::1'), sender('2001:db8:0:0:9:9:9:9')], ['1.2.3.4', '::ffff:1.2.3.4', '2001:db8:0:0', '2001:db8:0:0']);
});

test('the page opens the whole ACD by default, and says where a lone key goes', async () => {
  const client = await register(), html = await opened(client);
  assert.match(html, /value="user" id="w-user" checked/);
  assert.ok(html.indexOf('Tout votre ACD') < html.indexOf('Un seul dossier'));
  const lone = await (await approve(client, { ...A, key: '', way: 'user', password: 'typed-here' }, '7.7.7.7')).text();
  assert.ok(/role="alert">[^<]*Un seul dossier/.test(lone) && !lone.includes('typed-here'));
  assert.match(await (await approve(client, { ...A, key: '' }, '7.7.7.7')).text(), /Il manque la clé API/);
});

// One firm may do what it likes to itself. These tests are about the others.
async function crowded(acd, options = {}) {
  const firms = { active: id => id !== 'gone', byCode: () => null }, web = createNode((q, r) => app(q, r));
  await new Promise(done => web.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${web.address().port}`, access = hostedAccess({ firms }, { send: acd, ...options }), app = createHttpApp({ secret: SECRET, publicUrl: at }, { access, createServer });
  const token = (firm, more = { key: 'k' }) => sealer(SECRET).sign('access', { clientId: 'c', grant: { firm, url: `https://${firm}.test/cnx`, ...more } }, 600);
  const post = (t, body, more = {}) => fetch(`${at}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body), ...more });
  const tool = (name, args = {}, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  return { access, token, post, tool, close: () => { web.closeAllConnections(); web.close(); } };
}
const answer = (d, more = {}) => new Response(typeof d === 'string' ? d : JSON.stringify(d), { headers: { 'content-type': 'application/json' }, ...more });
const never = signal => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted'))));

test('a firm whose ACD is silent takes ten places, not everyone’s, and gives them back when it leaves', async () => {
  let asked = 0;
  const s = await crowded((u, { signal }) => (u.includes('//a.test') ? (asked++, never(signal)) : answer({ Code: 'D', Nom: 'B' }))), a1 = s.token('a'), leave = new AbortController();
  const waiting = Array.from({ length: 10 }, (_, i) => s.post(a1, s.tool('list_client_files', {}, i), { signal: leave.signal }).catch(e => e.name));
  await new Promise(r => setTimeout(r, 400));
  assert.equal((await s.post(a1, s.tool('list_client_files'))).status, 503);
  assert.match(await (await s.post(s.token('b'), s.tool('list_client_files'))).text(), /\\"name\\":\\"B/);
  leave.abort();
  await Promise.all(waiting);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(asked, 1, 'the nine calls behind the first never leave once their asker is gone');
  assert.equal((await s.post(a1, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 200);
  s.close();
});

test('a request has an end, one message, and a bounded reading', async () => {
  const s = await crowded((u, { signal }) => (u.includes('//a.test') ? never(signal) : u.includes('authentification') ? answer({ UUID: 'u' }) : answer(`{"Resultats":[{"Code":"D"}],"Pagination":{"Total":99999},"x":"${'x'.repeat(11 * 1024 * 1024)}"}`)), { deadline: 500 });
  assert.match(await (await s.post(s.token('a'), s.tool('list_client_files'))).text(), /took too long/);
  assert.equal((await s.post(s.token('a'), [s.tool('list_client_files'), s.tool('list_client_files', {}, 2)])).status, 400);
  assert.equal((await s.post(s.token('a'), s.tool('list_client_files', { search: 'x'.repeat(300_000) }))).status, 400);
  s.close();
  const wide = await crowded((u) => (u.includes('authentification') ? answer({ UUID: 'u' }) : answer(`{"Resultats":[{"Code":"D"}],"Pagination":{"Total":99999},"x":"${'x'.repeat(11 * 1024 * 1024)}"}`)));
  assert.match(await (await wide.post(wide.token('b', { user: 'u', password: 'p' }), wide.tool('list_client_files'))).text(), /reads too much/);
  wide.close();
});

test('the limits follow the firm, whatever the number of its accesses, and spare the others', async () => {
  const { access, close } = await crowded(() => answer([]));
  for (let i = 0; i < 300; i++) assert.equal(access.slowDown({ firm: 'a', key: `k${i}` }), false);
  assert.equal(access.slowDown({ firm: 'a', key: 'new' }), true);
  assert.equal(access.slowDown({ firm: 'b', key: 'new' }), false);
  const file = Buffer.alloc(16 * 1024 * 1024), of = firm => access.acd({ firm, url: 'https://a.test/cnx', key: 'k' }, 'https://x.test');
  of('a').keepFile('1', file);
  assert.throws(() => of('a').keepFile('2', file), /Too many files/);
  const { download } = of('b').keepFile('1', file), key = of('gone').keepFile('x', Buffer.from('x')).download.split('/').at(-1);
  assert.equal((await access.file(download.split('/').at(-1))).size, file.length);
  await assert.rejects(access.file(key), /expired/); // its firm is no longer on the list
  close();
});

test('whatever a server answers, the call ends and the process lives', async () => {
  const raw = { 600: 'HTTP/1.1 600 X\r\ncontent-length: 0\r\n\r\n', '000': 'HTTP/1.1 000 X\r\ncontent-length: 0\r\n\r\n', 101: 'HTTP/1.1 101 X\r\nconnection: upgrade\r\nupgrade: foo\r\n\r\n', short: 'HTTP/1.1 200 OK\r\ncontent-length: 20\r\n\r\nab', none: '', large: `HTTP/1.1 200 OK\r\ncontent-length: 200\r\n\r\n${'x'.repeat(200)}`, 302: 'HTTP/1.1 302 X\r\nlocation: https://127.0.0.1/\r\ncontent-length: 0\r\n\r\n', ok: 'HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok', 204: 'HTTP/1.1 204 No Content\r\n\r\n' };
  const tcp = createTcp(c => { c.on('error', () => {}); c.once('data', d => c.end(raw[/\/(\w+) HTTP/.exec(d)[1]])); });
  await new Promise(done => tcp.listen(0, '127.0.0.1', done));
  const request = (u, o, back) => plain({ ...o, host: '127.0.0.1', port: tcp.address().port, path: u.pathname, agent: false, lookup: undefined }, back);
  const get = k => Promise.race([publicFetch(`https://a.test/${k}`, { method: 'GET', max: 100 }, { request }), new Promise((_, no) => setTimeout(() => no(new Error('never settles')), 3000).unref())]);
  for (const k of ['600', '000', '101', 'short', 'none', 'large', '302']) await assert.rejects(get(k), e => !/never settles/.test(e.message), k);
  assert.equal(await (await get('ok')).text(), 'ok');
  assert.equal((await get('204')).status, 204);
  tcp.close();
});

test('removing a firm cuts it off at once, and leaves the others', async () => {
  const ta = await tokensFor(A), tb = await tokensFor(B);
  await new Promise(r => setTimeout(r, 20));
  await writeFile(file, JSON.stringify([b]));
  await assert.rejects(connect(ta.access_token));
  assert.equal((await fetch(`${url}/token`, form({ grant_type: 'refresh_token', client_id: ta.client.client_id, refresh_token: ta.refresh_token }))).status, 400);
  await (await connect(tb.access_token)).close();
  assert.equal((await fetch(`${url}/token`, form({ grant_type: 'refresh_token', client_id: tb.client.client_id, refresh_token: tb.refresh_token }))).status, 200);
  await writeFile(file, JSON.stringify([a, b]));
});

test('a code tied to an ACD address opens no other, even with an access already given', async () => {
  const code = newCode(), tied = newFirm('Cabinet A', code, 'https://A.test/CNX1/page?x=1'), typed = { ...A, code };
  assert.equal(tied.acd, 'https://a.test/cnx1');
  assert.throws(() => newFirm('x', code, 'a.test'), /full ACD address/);
  await writeFile(file, JSON.stringify([tied, b]));
  const t = await tokensFor(typed), client = await register();
  await (await connect(t.access_token)).close();
  for (const url of ['https://b.test/cnx1', 'https://a.test/cnx2']) assert.match(await (await approve(client, { ...typed, url, key: 'key-b' }, '8.8.8.1')).text(), /réservé à l’adresse ACD/);
  assert.match(await (await approve(client, { ...typed, url: 'a.test' }, '8.8.8.1')).text(), /pas complète/);
  await writeFile(file, JSON.stringify([{ ...tied, acd: 'https://a.test/cnx-moved' }, b]));
  await assert.rejects(connect(t.access_token));
  await writeFile(file, JSON.stringify([a, b]));
});

test('a list that cannot be read lets nobody in', async () => {
  const broken = join(dir, 'firms.json');
  await writeFile(broken, '{oops');
  assert.equal(readFirms(broken).byCode(codeA), undefined);
  await writeFile(broken, JSON.stringify([a, b]));
});

test('sign-in only goes back to known assistants', async () => {
  for (const ok of [BACK, 'https://claude.com/api/mcp/auth_callback', 'https://chatgpt.com/connector_platform_oauth_redirect', 'https://chatgpt.com/connector/oauth/Ab_1-2', 'https://callback.mistral.ai/v1/integrations_auth/oauth2_callback', 'https://global.consent.azure-apim.net/redirect/abc-1', 'http://localhost:3118/callback', 'http://127.0.0.1:33418/', 'cursor://anysphere.cursor-mcp/oauth/callback']) assert.ok(mayGoBackTo(ok), ok);
  for (const no of ['https://evil.test/', 'https://claude.ai.evil.test/api/mcp/auth_callback', 'https://claude.ai/other', 'https://vscode.dev/redirect', 'https://claude.ai@evil.test/api/mcp/auth_callback', 'http://localhost.evil.test/cb', 'http://localhost@evil.test/cb', 'https://chatgpt.com/connector/oauth/../../x', 'javascript:alert(1)', `${BACK}\n`]) assert.ok(!mayGoBackTo(no), no);
  assert.equal((await register('https://evil.test/')).status, 400);
});

test('the server only goes to public addresses', async () => {
  for (const no of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'x']) assert.equal(isPublicAddress(no), false, no);
  for (const yes of ['8.8.8.8', '137.74.1.1', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublicAddress(yes), true, yes);
  await assert.rejects(new Promise((y, n) => publicLookup('localhost', { all: true }, (e, l) => (e ? n(e) : y(l)))), /public/);
  for (const u of ['https://localhost/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://2130706433/x', 'https://0x7f.1/x', 'http://example.com/']) await assert.rejects(publicFetch(u), undefined, u);
});

test('the settings and the tokens: a weak secret is refused, a token serves one purpose and dies with the secret', () => {
  assert.throws(() => readHostedConfig({ ACD_SECRET: 'short', ACD_PUBLIC_URL: 'https://a.fr', ACD_FIRMS: 'x' }), /43/);
  assert.throws(() => readHostedConfig({ ACD_SECRET: SECRET, ACD_PUBLIC_URL: 'http://a.fr', ACD_FIRMS: 'x' }), /https/);
  assert.equal(readFirms('nowhere.json').byCode('x'), undefined);
  const s = sealer(SECRET), t = s.sign('refresh', { x: 1 }, 60);
  assert.equal(s.open('refresh', t).x, 1);
  for (const bad of [t.slice(0, -4) + 'AAAA', 'A' + t.slice(1), '', undefined, 'x.y']) assert.equal(s.open('refresh', bad), null);
  assert.equal(s.open('access', t), null);
  assert.equal(sealer('z'.repeat(48)).open('refresh', t), null);
  assert.equal(s.open('refresh', s.sign('refresh', {}, -5)), null);
});

test('the pages: the button for Claude carries the address, and nothing is loaded from elsewhere', async () => {
  const r = await fetch(`${url}/`), html = await r.text();
  assert.ok(html.includes(`connectorUrl=${encodeURIComponent(`${url}/mcp`)}`));
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  for (const p of [html, await (await fetch(`${url}/confidentialite`)).text(), await opened(await register())]) assert.ok(!/<script|src=|@import|url\((?!data:)/.test(p));
  const meta = await (await fetch(`${url}/.well-known/oauth-authorization-server`)).json();
  assert.ok(meta.issuer === url && meta.authorization_response_iss_parameter_supported);
});
