// The online mode, for assistants that live in the browser and cannot start a program on the computer: ChatGPT, Mistral,
// Copilot Studio, Claude on the web. Two kinds of server share this file:
// - one firm runs its own (--http), protected by one access key, which also works directly in the request
//   ("Authorization: Bearer <key>" or "X-API-Key: <key>");
// - one server for several firms (--hosted), where each firm types its own access: see hosted.js.
//
// Either way the assistant signs in with OAuth 2.1 (dynamic registration, PKCE) and opens our page once.
//
// Nothing is stored. Clients, codes and tokens are encrypted with a key drawn from the server's secret, so a restart logs
// nobody out, and changing the secret logs everybody out.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { basename } from 'node:path';
import { InvalidTargetError, InvalidClientMetadataError, InvalidGrantError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';
import { AcdError } from './acd.js';
import { readShared } from './files.js';
import { mayGoBackTo } from './hosted.js';
import { hostedPages } from './pages.js';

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
  // Known assistants are accepted already; this adds the exact address of another one.
  const returnTo = (env.ACD_RETURN_TO ?? '').split(',').map(x => x.trim()).filter(Boolean);
  return { accessKey, returnTo, publicUrl: url.origin, host: env.HOST || '127.0.0.1', port: Number(env.PORT) || 3000 };
}

/** What we hand out could otherwise be used at home to try access keys, millions a second. */
const slowKey = accessKey => scryptSync(accessKey, 'mcp-acd', 64, { N: 2 ** 15, maxmem: 64 * 1024 * 1024 });

/** Failures of one address over ten minutes. */
const counted = (map, from) => {
  for (const [k, a] of map) if (a.since < now() - 600) map.delete(k);
  return map.get(from) ?? map.set(from, { since: now(), n: 0 }).get(from);
};

/** Encrypts what is handed to the assistant and comes back later. Each use has its own label, so that a refresh token
 *  can never pass for an access token. */
export function sealer(secret) {
  const key = Buffer.from(hkdfSync('sha256', secret, 'mcp-acd', 'seal', 32)), macKey = Buffer.from(hkdfSync('sha256', secret, 'mcp-acd', 'mac', 32));
  return {
    mac: s => createHmac('sha256', macKey).update(s).digest('base64url'),
    sign: (kind, data, seconds) => {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(kind));
      return Buffer.concat([iv, c.update(JSON.stringify({ ...data, ...(seconds ? { exp: now() + seconds } : {}) }), 'utf8'), c.final(), c.getAuthTag()]).toString('base64url');
    },
    /** What was sealed, or null when it is forged, expired, or was made for another use. */
    open: (kind, token) => {
      try {
        const b = Buffer.from(String(token ?? ''), 'base64url');
        if (b.length < 30) return null;
        const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(kind)).setAuthTag(b.subarray(-16));
        const data = JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8'));
        return data.exp < now() ? null : data;
      } catch { return null; }
    },
  };
}

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:light-dark(#f4f5f7,#111315);color:light-dark(#16181d,#eceef1)}
main{width:min(420px,calc(100vw - 32px));box-sizing:border-box;background:light-dark(#fff,#1b1e22);border:1px solid light-dark(#dfe2e7,#2d3238);border-radius:14px;padding:28px}h1{font-size:21px;margin:0 0 12px}p{margin:0 0 14px}
label{display:block;font-size:14px;margin:18px 0 6px}input,button{width:100%;box-sizing:border-box;font:inherit;padding:11px 12px;border-radius:8px}input{border:1px solid light-dark(#b9bfc9,#4a515a);background:transparent;color:inherit}
button{margin-top:14px;border:0;background:light-dark(#16181d,#eceef1);color:light-dark(#fff,#16181d);font-weight:600;cursor:pointer}.bad{color:light-dark(#b3261e,#ff9d94)}b{overflow-wrap:anywhere}</style></head><body><main>${body}</main></body></html>`;

/** The way in of a server that belongs to one firm: one access key, one ACD access, one folder. */
const ownAccess = ({ accessKey, returnTo = [] }, acd, link) => ({
  mayGoBackTo: uri => mayGoBackTo(uri) || returnTo.includes(uri),
  enter: async body => { if (!same(body.key?.trim() ?? '', accessKey)) throw new AcdError('This is not the access key.'); return {}; },
  active: () => true,
  direct: token => same(token, accessKey),
  // A file saved here is out of the user's reach: they get a link that works for an hour.
  acd: () => ({ ...acd, linkTo: link }),
  slowDown: () => false,
});

/** Who is trying: an address, or for IPv6 its first half, since one subscriber holds all the others. */
export function sender(ip = '') {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [a, b] = ip.split('::').map(x => (x ? x.split(':') : [])), all = b ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return all.slice(0, 4).map(x => parseInt(x, 16).toString(16)).join(':');
}

/** `createServer` makes one MCP server. `acd` is the firm's client; a hosted server gives `access` instead (hosted.js). */
export function createHttpApp({ accessKey, secret, publicUrl, returnTo }, { acd, access, createServer }) {
  const { sign, open, mac } = sealer(secret ?? slowKey(accessKey)), usedCodes = new Map(), attempts = new Map(), demos = new Map(), wrongKeys = new Map();
  const door = access ?? ownAccess({ accessKey, returnTo }, acd, path => `${publicUrl}/files/${sign('file', { name: basename(path) }, HOUR)}`);
  const secretOf = (id, c) => (c.token_endpoint_auth_method === 'none' ? {} : { client_secret: mac(`secret ${id}`), client_secret_expires_at: 0 });

  const consent = (request, error, typed) => {
    const { client, redirect } = open('request', request) ?? {};
    if (door.hosted) return hostedPages.signIn({ request, client, redirect, error, typed, demo: door.demo, address: publicUrl });
    return page('Connect to ACD', `<h1>Connect ${esc(client)} to your ACD files</h1><p>It will be able to ${acd.canWrite ? 'read <b>and write</b>' : 'read'} the accounting this server opens, and what it reads is sent to its provider.</p><p>You will be sent back to <b>${esc(redirect)}</b>. Continue only if you have just added <b>${esc(publicUrl)}</b> to your assistant yourself.</p>
<form method="post" action="/approve"><input type="hidden" name="request" value="${esc(request)}"><label for="k">Access key</label><input id="k" name="key" type="password" autocomplete="off" required autofocus>${error ? `<p class="bad" role="alert">${esc(error)}</p>` : ''}<button>Connect</button></form>`);
  };
  const notice = (title, text) => (door.hosted ? hostedPages.notice(title, text) : page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`));
  const html = (res, status, body) => res.status(status).set({ 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; frame-ancestors 'none'; base-uri 'none'", 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store, no-transform' }).type('html').send(body);

  const tokens = (clientId, grant) => ({ access_token: sign('access', { clientId, grant }, HOUR), refresh_token: sign('refresh', { clientId, grant }, 90 * 24 * HOUR), token_type: 'bearer', expires_in: HOUR });
  const readCode = (client, code) => { const c = open('code', code); if (!c || c.clientId !== client.client_id) throw new InvalidGrantError('Invalid or expired code'); return c; };
  // The assistant says which server the access is for (RFC 8707). A trap server can name ours as its way in: people would
  // see our real page, and their access would then be sent to the trap.
  const forUs = (resource, client) => {
    if (!resource) return client && console.error(`mcp-acd: no resource named by ${String(client.client_name).replace(/[^\p{L}\p{N} .()-]/gu, '').slice(0, 40)}`);
    if (resource.origin !== publicUrl) throw new InvalidTargetError('This server only signs people in for itself');
  };
  const provider = {
    clientsStore: {
      registerClient: c => {
        const kept = { redirect_uris: c.redirect_uris.map(String), client_name: String(c.client_name ?? 'An assistant').slice(0, 80), token_endpoint_auth_method: c.token_endpoint_auth_method ?? 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
        // VS Code names several addresses at once: the known ones are kept, the others dropped.
        const refused = kept.redirect_uris.find(u => !door.mayGoBackTo(u));
        kept.redirect_uris = kept.redirect_uris.filter(u => door.mayGoBackTo(u));
        if (!kept.redirect_uris.length || kept.redirect_uris.length > 10) {
          // The host alone, to learn that an assistant changed its address.
          let host = 'an unreadable address';
          try { host = new URL(refused).host.slice(0, 120) || new URL(refused).protocol; } catch { /* kept as it is */ }
          console.error(`mcp-acd: sign-in refused for ${host}`);
          throw new InvalidClientMetadataError('This redirect address is not one of a known assistant');
        }
        const client_id = sign('client', kept);
        return { ...kept, client_id, client_id_issued_at: now(), ...secretOf(client_id, kept) };
      },
      getClient: id => { const c = open('client', id); return c ? { ...c, client_id: id, ...secretOf(id, c) } : undefined; },
    },
    authorize: async (client, p, res) => {
      forUs(p.resource, client);
      const u = new URL(p.redirectUri);
      html(res, 200, consent(sign('request', { clientId: client.client_id, client: client.client_name, redirect: u.host || u.protocol, redirectUri: p.redirectUri, challenge: p.codeChallenge, state: p.state }, 1800)));
    },
    challengeForAuthorizationCode: async (client, code) => readCode(client, code).challenge,
    exchangeAuthorizationCode: async (client, code, _verifier, redirectUri, resource) => {
      forUs(resource);
      const c = readCode(client, code);
      if (redirectUri !== undefined && redirectUri !== c.redirectUri) throw new InvalidGrantError('redirect_uri does not match');
      for (const [id, exp] of usedCodes) if (exp < now()) usedCodes.delete(id);
      if (usedCodes.has(c.id)) throw new InvalidGrantError('This code was already used');
      usedCodes.set(c.id, c.exp);
      return tokens(client.client_id, c.grant);
    },
    exchangeRefreshToken: async (client, token, _scopes, resource) => {
      forUs(resource);
      const t = open('refresh', token);
      if (t?.clientId !== client.client_id || !door.active(t.grant)) throw new InvalidGrantError('Invalid or expired refresh token');
      return tokens(client.client_id, t.grant);
    },
    verifyAccessToken: async token => { const t = open('access', token); if (!t) throw new InvalidTokenError('Invalid or expired token'); return { token, clientId: t.clientId, scopes: [], expiresAt: t.exp }; },
  };

  const app = express().disable('x-powered-by').set('trust proxy', 1);
  // Some clients send their secret as Basic credentials, which the SDK does not read.
  app.use('/token', express.urlencoded({ extended: false }), (req, _res, next) => {
    const basic = /^Basic (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (basic && req.body && !req.body.client_secret) { const [id, secret] = Buffer.from(basic, 'base64').toString('utf8').split(':').map(x => { try { return decodeURIComponent(x); } catch { return x; } }); Object.assign(req.body, { client_id: id, client_secret: secret }); }
    next();
  });
  // Written here rather than by the SDK, to announce the "iss" parameter: with it, ChatGPT always comes back to the same
  // address. offline_access is announced because ChatGPT stays signed in only then.
  const describe = (path, data) => app.get(path, (_req, res) => res.set({ 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'cache-control': 'public, max-age=300' }).json(data));
  app.options('/.well-known/{*any}', (_req, res) => res.set({ 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }).sendStatus(204));
  // People paste the address they have before them: the demo page's, the guide's, /sse. A POST there is an assistant, so it
  // gets the same answer as on /mcp. A strict assistant compares its address with the one described: any starts with "/".
  const doors = ['/mcp', '/', ...(door.demo ? ['/demo'] : [])], described = path => `/.well-known/oauth-protected-resource${path === '/' ? '/home' : path}`;
  for (const path of doors) describe(path === '/mcp' ? [described(path), '/.well-known/oauth-protected-resource'] : described(path), { resource: `${publicUrl}${path}`, authorization_servers: [publicUrl], scopes_supported: ['offline_access'], bearer_methods_supported: ['header'], resource_name: 'ACD (mcp-acd)' });
  describe('/.well-known/oauth-authorization-server', { issuer: publicUrl, authorization_endpoint: `${publicUrl}/authorize`, token_endpoint: `${publicUrl}/token`, registration_endpoint: `${publicUrl}/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic', 'none'], scopes_supported: ['offline_access'], authorization_response_iss_parameter_supported: true });
  // An assistant's own servers make these calls for all of its users, from a few addresses: the usual limits are too low.
  const limit = (max, minutes) => ({ rateLimit: { max, windowMs: minutes * 60_000, validate: false } });
  // The errors sent back to the assistant carry "iss" too: a strict one drops an answer without it.
  app.use('/authorize', (_req, res, next) => {
    const go = res.redirect.bind(res);
    res.redirect = (status, to) => { const u = new URL(to); u.searchParams.set('iss', publicUrl); go(status, u.href); };
    next();
  });
  app.use('/authorize', authorizationHandler({ provider, ...limit(200, 15) }));
  app.use('/token', tokenHandler({ provider, ...limit(2000, 15) }));
  app.use('/register', clientRegistrationHandler({ clientsStore: provider.clientsStore, clientIdGeneration: false, clientSecretExpirySeconds: 0, ...limit(300, 60) }));

  app.post('/approve', express.urlencoded({ extended: false, limit: '20kb' }), async (req, res) => {
    const body = req.body ?? {}, r = open('request', body.request);
    if (!r) return html(res, 400, door.hosted ? notice('Cette page a expiré', 'Relancez la connexion depuis votre assistant.') : notice('This page has expired', 'Start the connection again from your assistant.'));
    // The demo needs no code, so nothing can be guessed there: it only has a much wider limit of its own.
    const demo = Boolean(body.demo && door.demo), mine = counted(demo ? demos : attempts, sender(req.ip));
    if (mine.n >= (demo ? 60 : 10)) return html(res, 429, consent(body.request, door.hosted ? 'Trop d’essais. Attendez dix minutes.' : 'Too many attempts. Wait ten minutes.', body));
    mine.n++;
    let grant;
    try { grant = await door.enter(body, r.redirectUri); } catch (e) { return html(res, 401, consent(body.request, e instanceof AcdError ? e.message : 'Error', body)); }
    if (!demo) mine.n--; // a success is no failure, and does not wipe the failures before it either
    door.entered?.(grant, r.client, req.ip);
    const to = new URL(r.redirectUri);
    to.searchParams.set('code', sign('code', { id: randomUUID(), clientId: r.clientId, redirectUri: r.redirectUri, challenge: r.challenge, grant }, 300));
    if (r.state !== undefined) to.searchParams.set('state', r.state);
    to.searchParams.set('iss', publicUrl);
    res.set({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).redirect(302, to.href);
  });

  const signedIn = (req, res, next) => {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1]?.trim() ?? req.headers['x-api-key'];
    let grant = token && open('access', token)?.grant;
    // The access key itself, typed in the assistant: after a hundred wrong ones, this address has to sign in on the page.
    if (token && !grant && door.direct) { const wrong = counted(wrongKeys, sender(req.ip)); if (wrong.n < 100 && door.direct(token)) grant = {}; else if (token.length < 100) wrong.n++; /* longer, it is one of our own tokens that ended */ }
    if (grant && door.active(grant)) { req.grant = grant; return next(); }
    res.status(401).set('www-authenticate', `Bearer ${token ? 'error="invalid_token", ' : ''}resource_metadata="${publicUrl}${described(doors.find(d => d === req.path.replace(/(.)\/+$/, '$1')) ?? '/')}"`).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Sign in first' } });
  };
  // Once, whichever comes first. A request queued behind another on the same connection never sees its own "close".
  const whenGone = (req, res, run) => {
    const { socket } = req;
    let left = false;
    const leave = () => { if (left) return; left = true; res.off('close', leave); socket.off('close', leave); run(); };
    res.on('close', leave); socket.on('close', leave);
    return leave;
  };
  const gone = (req, res) => res.closed || res.destroyed || req.socket.destroyed;
  const downloads = new Map();
  app.get('/files/:token', async (req, res) => {
    try {
      const f = door.file ? await door.file(req.params.token) : open('file', req.params.token);
      if (!f) throw new AcdError('expired');
      const bytes = f.bytes ?? await readShared(acd.folder, f.name), who = f.firm ?? '', mine = downloads.get(who) ?? 0;
      if (gone(req, res)) return;
      if (mine >= 6 || [...downloads.values()].reduce((t, n) => t + n, 0) >= 30) return html(res, 429, door.hosted ? notice('Trop de téléchargements à la fois', 'Rouvrez ce lien dans un instant.') : notice('Too many downloads at once', 'Open this link again in a moment.'));
      downloads.set(who, mine + 1);
      const clock = setTimeout(() => res.destroy(), 120_000);
      whenGone(req, res, () => { clearTimeout(clock); if (downloads.get(who) > 1) downloads.set(who, downloads.get(who) - 1); else downloads.delete(who); });
      res.set({ 'cache-control': 'private, no-store', 'content-security-policy': 'sandbox', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }).attachment(f.name).send(bytes);
    } catch { html(res, 404, door.hosted ? notice('Ce lien a expiré', 'Redemandez le fichier à votre assistant.') : notice('This link has expired', 'Ask your assistant for the file again.')); }
  });

  let running = 0;
  app.post('/{*any}', signedIn, express.json({ limit: door.hosted ? '200kb' : '2mb' }), async (req, res) => {
    // One message per request, as the protocol now has it: a list of a hundred would count as one.
    if (door.hosted && Array.isArray(req.body)) return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Send one message at a time.' } });
    if (gone(req, res)) return; // while its body was being read: "close" has passed
    const slow = door.slowDown(req.grant), task = !slow && await door.task?.(req.grant, () => gone(req, res)), busy = door.task ? !slow && !task : running >= 60;
    if (gone(req, res)) return task && task.end();
    if (busy || slow) return res.status(busy ? 503 : 429).set('retry-after', '30').json({ jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Too many requests at once. Try again in a moment.' } });
    running++;
    let transport, server, last;
    const leave = whenGone(req, res, () => { running--; if (task) { clearTimeout(last); task.end(); } transport?.close(); server?.close(); });
    transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    server = createServer(door.acd(req.grant, publicUrl, task));
    // Past its time the request gets its answer from the tools; a request that was cancelled never would.
    last = task && setTimeout(() => { if (res.headersSent) res.destroy(); else res.status(504).json({ jsonrpc: '2.0', id: null, error: { code: -32003, message: 'This took too long.' } }); leave(); }, task.time + 3000);
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  const usePost = (_req, res) => res.status(405).set('allow', 'POST').json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST' } });
  // Someone who opens this address to see what it is: tell them where it goes.
  const person = req => door.hosted && req.method === 'GET' && /text\/html/.test(req.headers.accept ?? '');
  app.get('/mcp', (req, res, next) => (person(req) ? html(res, 200, notice('Cette adresse se colle dans votre IA', `Copiez ${publicUrl}/mcp dans les connecteurs de Claude, ChatGPT, Mistral ou Copilot Studio. Pour le mode d’emploi, cliquez sur « Connecteur ACD » en haut de cette page.`)) : next()));
  app.all('/mcp', signedIn, usePost);
  // An assistant also tries to listen with a GET, and must not be handed the page a person would see.
  app.get('/{*any}', (req, res, next) => (/text\/event-stream/.test(req.headers.accept ?? '') ? usePost(req, res) : next()));
  app.delete('/{*any}', usePost);
  app.get('/', (_req, res) => html(res, 200, door.hosted ? hostedPages.home(publicUrl, door.demo) : page('mcp-acd', `<h1>mcp-acd is running</h1><p>Add this address to your assistant:</p><p><b>${esc(publicUrl)}/mcp</b></p>`)));
  if (door.hosted) for (const [path, make] of [['/confidentialite', hostedPages.privacy], ['/guide', hostedPages.guide], ...(door.demo ? [['/demo', hostedPages.demo]] : [])]) app.get(path, (_req, res) => html(res, 200, make(publicUrl)));
  app.use((req, res) => (person(req) ? html(res, 404, notice('Cette page n’existe pas', 'Vérifiez l’adresse, ou cliquez sur « Connecteur ACD » en haut de cette page.')) : res.status(404).json({ error: 'not_found' })));
  app.use((_err, _req, res, _next) => { if (!res.headersSent) res.status(400).json({ error: 'bad_request' }); });
  return app;
}
