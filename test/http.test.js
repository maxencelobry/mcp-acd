// The online mode, driven the way ChatGPT, Mistral and Copilot Studio do it: sign in, then call the tools.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createClient, readConfig } from '../server/acd.js';
import { createHttpApp, readHttpConfig } from '../server/http.js';
import { createServer } from '../server/index.js';

const KEY = 'a-long-access-key-for-the-tests', BACK = 'https://chatgpt.test/callback';
let http, url;
before(async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mcp-acd-')), fake = async u => new Response(JSON.stringify(/exercices/.test(u) ? [{ DateDebut: '2026-01-01', DateFin: '2026-12-31', Courant: 1 }] : /fec/.test(u) ? 'x' : {}), { headers: { 'content-type': 'application/json' } });
  const acd = createClient(readConfig({ ACD_URL: 'https://acd.test/cnx1', ACD_API_KEY: 'k', ACD_FOLDER: folder }), { fetch: fake });
  // The public address must be known before the app is made: take a free port first.
  http = await new Promise(done => { const s = createHttpAppOn(acd, done); return s; });
});
function createHttpAppOn(acd, done) {
  let app;
  const server = globalThis.process.getBuiltinModule('node:http').createServer((q, r) => app(q, r)).listen(0, '127.0.0.1', () => { url = `http://127.0.0.1:${server.address().port}`; app = createHttpApp({ accessKey: KEY, publicUrl: url, returnTo: [BACK] }, { acd, createServer }); done(server); });
  return server;
}
after(() => http.close());

const form = o => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o), redirect: 'manual' });
const verifier = 'v'.repeat(50), challenge = createHash('sha256').update(verifier).digest('base64url');
const register = async (more = {}) => (await fetch(`${url}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [BACK], client_name: '<i>ChatGPT', token_endpoint_auth_method: 'none', ...more }) })).json();
const authorize = async (client, redirect = BACK) => fetch(`${url}/authorize?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 's1', resource: `${url}/mcp` })}`, { redirect: 'manual' });
const requestIn = html => /name="request" value="([^"]+)"/.exec(html)[1];
const signIn = async client => new URL((await fetch(`${url}/approve`, form({ request: requestIn(await (await authorize(client)).text()), key: KEY }))).headers.get('location'));
const exchange = (client, code, more = {}) => fetch(`${url}/token`, form({ grant_type: 'authorization_code', client_id: client.client_id, code, code_verifier: verifier, redirect_uri: BACK, ...more }));
const connect = async headers => { const c = new Client({ name: 't', version: '1' }); await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } })); return c; };

test('the server refuses to start with a weak key or without https', () => {
  assert.throws(() => readHttpConfig({ ACD_ACCESS_KEY: 'short', ACD_PUBLIC_URL: 'https://a.fr' }), /24 characters/);
  assert.throws(() => readHttpConfig({ ACD_ACCESS_KEY: KEY, ACD_PUBLIC_URL: 'http://a.fr' }), /https/);
  assert.equal(readHttpConfig({ ACD_ACCESS_KEY: KEY, ACD_PUBLIC_URL: 'https://a.fr/x' }).host, '127.0.0.1');
});

test('nobody gets in without signing in, and the refusal says where to', async () => {
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { 'x-api-key': 'wrong' }]) {
    const r = await fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
    assert.equal(r.status, 401);
    const meta = /resource_metadata="([^"]+)"/.exec(r.headers.get('www-authenticate'))[1], resource = await (await fetch(meta)).json();
    assert.equal(resource.resource, `${url}/mcp`);
    const server = await (await fetch(`${url}/.well-known/oauth-authorization-server`)).json();
    assert.ok(server.registration_endpoint && server.code_challenge_methods_supported.includes('S256'));
  }
});

test('the full sign-in: register, access key, code, tokens, tools, refresh', async () => {
  const client = await register(), html = await (await authorize(client)).text();
  assert.ok(html.includes('&lt;i&gt;ChatGPT') && html.includes('chatgpt.test') && !html.includes('<i>'));
  const back = await signIn(client);
  assert.equal(back.origin + back.pathname, BACK);
  assert.equal(back.searchParams.get('state'), 's1');
  const t = await (await exchange(client, back.searchParams.get('code'))).json(), c = await connect({ authorization: `Bearer ${t.access_token}` });
  assert.ok((await c.listTools()).tools.length > 15);
  assert.match((await c.callTool({ name: 'fiscal_years', arguments: {} })).content[0].text, /2026-01-01/);
  await c.close();
  const again = await (await fetch(`${url}/token`, form({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token: t.refresh_token }))).json();
  await (await connect({ authorization: `Bearer ${again.access_token}` })).close();
  await assert.rejects(connect({ authorization: `Bearer ${t.refresh_token}` }), 'a refresh token opens nothing by itself');
});

test('sign-in goes back to known assistants only, and a wrong key typed in the assistant is not tried for ever', async () => {
  assert.equal((await register({ redirect_uris: ['https://evil.test/cb'] })).error, 'invalid_client_metadata');
  for (const u of ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:4/cb']) assert.ok((await register({ redirect_uris: [u] })).client_id, u);
  assert.deepEqual((await register({ redirect_uris: ['http://127.0.0.1:3/', 'https://vscode.dev/redirect'] })).redirect_uris, ['http://127.0.0.1:3/']);
  for (let i = 0; i < 101; i++) await fetch(`${url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${'x'.repeat(200)}`, 'x-forwarded-for': '7.7.7.9' } });
  const ask = (key, ip) => fetch(`${url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'x-forwarded-for': ip } }).then(r => r.status);
  for (let i = 0; i < 100; i++) await ask(`wrong-${i}`, '7.7.7.7');
  assert.equal(await ask(KEY, '7.7.7.7'), 401);
  for (const ip of ['7.7.7.8', '7.7.7.9']) assert.notEqual(await ask(KEY, ip), 401);
});

test('a wrong key, a used code, a wrong verifier, another client or another address are refused', async () => {
  const client = await register(), other = await register({ client_name: 'Other' });
  const wrong = await fetch(`${url}/approve`, form({ request: requestIn(await (await authorize(client)).text()), key: 'nope' }));
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('location'), null);
  assert.equal((await authorize(client, 'https://evil.test/')).status, 400);
  const code = (await signIn(client)).searchParams.get('code');
  assert.equal((await exchange(client, code, { code_verifier: 'w'.repeat(50) })).status, 400);
  assert.equal((await exchange(other, code)).status, 400);
  assert.equal((await exchange(client, code)).status, 200);
  assert.equal((await exchange(client, code)).status, 400);
  assert.equal((await fetch(`${url}/approve`, form({ request: 'forged.x', key: KEY }))).status, 400);
});

test('a client with a secret must give it, in the body or as Basic credentials', async () => {
  const client = await register({ token_endpoint_auth_method: 'client_secret_basic' });
  assert.ok(client.client_secret);
  assert.equal((await exchange(client, (await signIn(client)).searchParams.get('code'))).status, 400);
  const f = form({ grant_type: 'authorization_code', code: (await signIn(client)).searchParams.get('code'), code_verifier: verifier, redirect_uri: BACK });
  f.headers.authorization = `Basic ${Buffer.from(`${client.client_id}:${client.client_secret}`).toString('base64')}`;
  assert.equal((await fetch(`${url}/token`, f)).status, 200);
});

test('the access key also works directly, and a saved file comes back as a link', async () => {
  for (const headers of [{ authorization: `Bearer ${KEY}` }, { 'x-api-key': KEY }]) {
    const c = await connect(headers), r = JSON.parse((await c.callTool({ name: 'export_fec', arguments: {} })).content[0].text);
    assert.ok(r.download.startsWith(`${url}/files/`) && !r.saved);
    const file = await fetch(r.download);
    assert.match(file.headers.get('content-disposition'), /attachment/);
    assert.equal(await file.text(), '"x"');
    assert.equal((await fetch(`${r.download}x`)).status, 404);
    await c.close();
  }
});
