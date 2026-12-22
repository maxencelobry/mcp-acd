// The online mode, for assistants that live in the browser and cannot start a program on the computer: ChatGPT, Mistral,
// Copilot Studio, Claude on the web. One firm runs one server, behind HTTPS, protected by one access key.
//
// Two ways to sign in, both opened by that key:
// - OAuth 2.1 (dynamic registration, PKCE): the assistant opens our page, the user types the key once;
// - the key itself in the request, "Authorization: Bearer <key>" or "X-API-Key: <key>".
//
// Nothing is stored. Clients, codes and tokens are signed with a secret drawn from the access key, so a restart logs
// nobody out, and changing the key logs everybody out.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { basename } from 'node:path';
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { InvalidGrantError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';
import { AcdError } from './acd.js';
import { readShared } from './files.js';

const HOUR = 3600;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const now = () => Math.floor(Date.now() / 1000);
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

export function readHttpConfig(env = process.env) {
  const accessKey = env.ACD_ACCESS_KEY?.trim() ?? '';
  if (accessKey.length < 24) throw new AcdError(`ACD_ACCESS_KEY must be a secret of at least 24 characters. For example: ${randomUUID().replaceAll('-', '')}`);
  let url;
  try { url = new URL(env.ACD_PUBLIC_URL); } catch { throw new AcdError('ACD_PUBLIC_URL is missing: the https address people reach this server at, for example https://acd.your-firm.fr'); }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new AcdError('ACD_PUBLIC_URL must start with https://');
  return { accessKey, publicUrl: url.origin, host: env.HOST || '127.0.0.1', port: Number(env.PORT) || 3000 };
}

function signer(accessKey) {
  const secret = createHash('sha256').update(`mcp-acd ${accessKey}`).digest(), mac = s => createHmac('sha256', secret).update(s).digest('base64url');
  return {
    mac,
    sign: (kind, data, seconds) => { const body = Buffer.from(JSON.stringify({ kind, ...data, ...(seconds ? { exp: now() + seconds } : {}) })).toString('base64url'); return `${body}.${mac(body)}`; },
    /** The signed data, or null when it is forged, expired, or was made for another use. */
    open: (kind, token) => {
      const [body, sig, more] = String(token ?? '').split('.');
      if (!body || !sig || more !== undefined || !same(mac(body), sig)) return null;
      const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return data.kind === kind && !(data.exp < now()) ? data : null;
    },
  };
}

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:light-dark(#f4f5f7,#111315);color:light-dark(#16181d,#eceef1)}
main{width:min(420px,calc(100vw - 32px));box-sizing:border-box;background:light-dark(#fff,#1b1e22);border:1px solid light-dark(#dfe2e7,#2d3238);border-radius:14px;padding:28px}h1{font-size:21px;margin:0 0 12px}p{margin:0 0 14px}
label{display:block;font-size:14px;margin:18px 0 6px}input,button{width:100%;box-sizing:border-box;font:inherit;padding:11px 12px;border-radius:8px}input{border:1px solid light-dark(#b9bfc9,#4a515a);background:transparent;color:inherit}
button{margin-top:14px;border:0;background:light-dark(#16181d,#eceef1);color:light-dark(#fff,#16181d);font-weight:600;cursor:pointer}.bad{color:light-dark(#b3261e,#ff9d94)}b{overflow-wrap:anywhere}</style></head><body><main>${body}</main></body></html>`;

/** `createServer` makes one MCP server; `acd` is shared, so that calls to the firm's server still leave one at a time. */
export function createHttpApp({ accessKey, publicUrl }, { acd, createServer }) {
  const { sign, open, mac } = signer(accessKey), usedCodes = new Map(), attempts = [];
  const secretOf = (id, c) => (c.token_endpoint_auth_method === 'none' ? {} : { client_secret: mac(`secret ${id}`), client_secret_expires_at: 0 });

  const consent = (request, error) => {
    const { client, redirect } = open('request', request) ?? {};
    return page('Connect to ACD', `<h1>Connect ${esc(client)} to your ACD files</h1><p>It will be able to ${acd.canWrite ? 'read <b>and write</b>' : 'read'} the accounting this server opens, and what it reads is sent to its provider.</p><p>You will be sent back to <b>${esc(redirect)}</b>. Continue only if you have just started this yourself.</p>
<form method="post" action="/approve"><input type="hidden" name="request" value="${esc(request)}"><label for="k">Access key</label><input id="k" name="key" type="password" autocomplete="off" required autofocus>${error ? `<p class="bad" role="alert">${esc(error)}</p>` : ''}<button>Connect</button></form>`);
  };
  const html = (res, status, body) => res.status(status).set({ 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'", 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' }).type('html').send(body);

  const tokens = clientId => ({ access_token: sign('access', { clientId }, HOUR), refresh_token: sign('refresh', { clientId }, 90 * 24 * HOUR), token_type: 'bearer', expires_in: HOUR });
  const readCode = (client, code) => { const c = open('code', code); if (!c || c.clientId !== client.client_id) throw new InvalidGrantError('Invalid or expired code'); return c; };
  const provider = {
    clientsStore: {
      registerClient: c => {
        const kept = { redirect_uris: c.redirect_uris.map(String), client_name: String(c.client_name ?? 'An assistant').slice(0, 80), token_endpoint_auth_method: c.token_endpoint_auth_method ?? 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
        const client_id = sign('client', kept);
        return { ...kept, client_id, client_id_issued_at: now(), ...secretOf(client_id, kept) };
      },
      getClient: id => { const c = open('client', id); if (!c) return undefined; const { kind, ...kept } = c; return { ...kept, client_id: id, ...secretOf(id, kept) }; },
    },
    authorize: async (client, p, res) => {
      const u = new URL(p.redirectUri);
      html(res, 200, consent(sign('request', { clientId: client.client_id, client: client.client_name, redirect: u.host || u.protocol, redirectUri: p.redirectUri, challenge: p.codeChallenge, state: p.state }, 600)));
    },
    challengeForAuthorizationCode: async (client, code) => readCode(client, code).challenge,
    exchangeAuthorizationCode: async (client, code, _verifier, redirectUri) => {
      const c = readCode(client, code);
      if (redirectUri !== undefined && redirectUri !== c.redirectUri) throw new InvalidGrantError('redirect_uri does not match');
      for (const [id, exp] of usedCodes) if (exp < now()) usedCodes.delete(id);
      if (usedCodes.has(c.id)) throw new InvalidGrantError('This code was already used');
      usedCodes.set(c.id, c.exp);
      return tokens(client.client_id);
    },
    exchangeRefreshToken: async (client, token) => { if (open('refresh', token)?.clientId !== client.client_id) throw new InvalidGrantError('Invalid or expired refresh token'); return tokens(client.client_id); },
    verifyAccessToken: async token => { const t = open('access', token); if (!t) throw new InvalidTokenError('Invalid or expired token'); return { token, clientId: t.clientId, scopes: [], expiresAt: t.exp }; },
  };

  const app = express().disable('x-powered-by').set('trust proxy', 1);
  // Some clients send their secret as Basic credentials, which the SDK does not read.
  app.use('/token', express.urlencoded({ extended: false }), (req, _res, next) => {
    const basic = /^Basic (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (basic && req.body && !req.body.client_id) { const [id, secret] = Buffer.from(basic, 'base64').toString('utf8').split(':').map(x => { try { return decodeURIComponent(x); } catch { return x; } }); Object.assign(req.body, { client_id: id, client_secret: secret }); }
    next();
  });
  app.use(mcpAuthRouter({ provider, issuerUrl: new URL(publicUrl), resourceServerUrl: new URL('/mcp', publicUrl), resourceName: 'ACD (mcp-acd)', scopesSupported: ['offline_access'], // ChatGPT stays signed in only when this is announced
    clientRegistrationOptions: { clientIdGeneration: false, clientSecretExpirySeconds: 0 } }));

  app.post('/approve', express.urlencoded({ extended: false, limit: '20kb' }), async (req, res) => {
    const r = open('request', req.body?.request);
    if (!r) return html(res, 400, page('Expired', '<h1>This page has expired</h1><p>Start the connection again from your assistant.</p>'));
    // The key is far too long to be guessed; this only keeps the log and the machine quiet.
    while (attempts[0] < now() - 60) attempts.shift();
    if (attempts.length >= 20) return html(res, 429, consent(req.body.request, 'Too many attempts. Wait a minute.'));
    if (!same(req.body.key?.trim() ?? '', accessKey)) { attempts.push(now()); return html(res, 401, consent(req.body.request, 'This is not the access key.')); }
    const to = new URL(r.redirectUri);
    to.searchParams.set('code', sign('code', { id: randomUUID(), clientId: r.clientId, redirectUri: r.redirectUri, challenge: r.challenge }, 300));
    if (r.state !== undefined) to.searchParams.set('state', r.state);
    res.set('cache-control', 'no-store').redirect(302, to.href);
  });

  const signedIn = (req, res, next) => {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1]?.trim() ?? req.headers['x-api-key'];
    if (token && (same(token, accessKey) || open('access', token))) return next();
    res.status(401).set('www-authenticate', `Bearer ${token ? 'error="invalid_token", ' : ''}resource_metadata="${publicUrl}/.well-known/oauth-protected-resource/mcp"`).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Sign in first' } });
  };
  // A file saved here is out of the user's reach: they get a link that works for an hour.
  const online = { ...acd, linkTo: path => `${publicUrl}/files/${sign('file', { name: basename(path) }, HOUR)}` };
  app.get('/files/:token', async (req, res) => {
    const f = open('file', req.params.token);
    try { if (!f) throw new AcdError('expired'); res.set({ 'cache-control': 'private, no-store', 'content-security-policy': 'sandbox', 'x-content-type-options': 'nosniff' }).attachment(f.name).send(await readShared(acd.folder, f.name)); } catch { html(res, 404, page('Not found', '<h1>This link has expired</h1><p>Ask your assistant for the file again.</p>')); }
  });

  app.post('/mcp', signedIn, express.json({ limit: '2mb' }), async (req, res) => {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true }), server = createServer(online);
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', signedIn, (_req, res) => res.status(405).set('allow', 'POST').json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST' } }));
  app.get('/', (_req, res) => html(res, 200, page('mcp-acd', `<h1>mcp-acd is running</h1><p>Add this address to your assistant:</p><p><b>${esc(publicUrl)}/mcp</b></p>`)));
  app.use((_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use((_err, _req, res, _next) => { if (!res.headersSent) res.status(400).json({ error: 'bad_request' }); });
  return app;
}
