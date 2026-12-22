// The pages of the hosted mode, in French: accountants read them. No script and nothing loaded from elsewhere, so that a
// page where an ACD key is typed can only do what is written here.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CONTACT = 'https://maxencelobry.tech/acd/';

const STYLE = `*{box-sizing:border-box}body{margin:0;background:#FBFBF9;color:#16171D;font:16px/1.6 Inter,"Segoe UI",system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
main{width:min(100% - 40px,var(--w,460px));margin:0 auto;padding:56px 0 72px}h1{font-size:30px;line-height:1.15;letter-spacing:-.025em;margin:0 0 12px;text-wrap:balance}h2{font-size:19px;letter-spacing:-.01em;margin:36px 0 8px}
p{margin:0 0 14px}.g{color:#5F6470}a{color:#2453D3}.card{background:#fff;border:1px solid #E1E1DD;border-radius:14px;padding:24px;margin-top:24px}
label{display:block;font-weight:600;font-size:15px;margin:20px 0 6px}form>label:first-of-type{margin-top:0}.h{color:#5F6470;font-size:14px;line-height:1.45;margin:6px 0 0}
input[type=text],input[type=password]{width:100%;font:inherit;padding:12px 13px;border:1px solid #C5C6C2;border-radius:9px;background:#fff;color:inherit}input:focus-visible,button:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid #2453D3;outline-offset:2px}
.b{display:block;width:100%;font:inherit;font-weight:600;text-align:center;text-decoration:none;padding:14px 18px;border:0;border-radius:10px;background:#16171D;color:#fff;cursor:pointer}form .b{margin-top:24px}
fieldset{border:0;padding:0;margin:20px 0 0}legend{font-weight:600;font-size:15px;padding:0;margin-bottom:6px}.w{display:flex;gap:10px;align-items:baseline;font-weight:400;margin:0;padding:9px 0}.w input{flex:none}
.u{display:none}form:has(#w-user:checked) .u{display:block}form:has(#w-user:checked) .k{display:none}
.bad{background:#FDF0EE;color:#96231A;border-radius:9px;padding:12px 14px;margin:0 0 20px}ul{margin:18px 0 0;padding:0;list-style:none;font-size:14px;color:#5F6470}li{padding:4px 0}
ol{margin:0;padding-left:22px}ol li{padding:3px 0}code{font:600 15px ui-monospace,Consolas,monospace;background:#F0F0EC;border-radius:7px;padding:9px 12px;display:block;margin:8px 0;overflow-wrap:anywhere;user-select:all}
details{border-top:1px solid #E1E1DD;padding:14px 0}details:last-of-type{border-bottom:1px solid #E1E1DD}summary{cursor:pointer;font-weight:600}details>:nth-child(2){margin-top:12px}@media(max-width:480px){main{padding-top:36px}.card{padding:20px 18px}h1{font-size:26px}}`;
// French punctuation holds to its word: no « alone at the end of a line.
const french = s => s.replace(/« /g, '«\u00a0').replace(/ ([»?!:;])(?=[\s<.,]|$)/g, '\u00a0$1').replace('942 130 162 00020', '942\u00a0130\u00a0162\u00a000020');
const page = (title, body, width) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${width ? `:root{--w:${width}}` : ''}${STYLE}</style></head><body><main>${french(body)}</main></body></html>`;

const signIn = ({ request, client, redirect, error, typed = {} }) => {
  const user = typed.way === 'user', local = /^(localhost|127\.|\[::1\])/.test(redirect ?? '');
  // What was typed comes back after an error, except the secrets.
  return page('Connecter votre ACD', `<h1>Connecter ${esc(client)} à votre ACD</h1><p class="g">L’accès est en lecture seule. Rien ne peut être modifié dans votre comptabilité.</p>
<form class="card" method="post" action="/approve">${error ? `<p class="bad" role="alert">${esc(error)}</p>` : ''}<input type="hidden" name="request" value="${esc(request)}">
<label for="code">Code d’accès du cabinet</label><input id="code" name="code" type="text" value="${esc(typed.code)}" placeholder="ABCDE-FGHJK-MNPQR" autocomplete="off" autocapitalize="characters" spellcheck="false" required${typed.code ? '' : ' autofocus'}>
<label for="url">Adresse de votre ACD</label><input id="url" name="url" type="text" inputmode="url" value="${esc(typed.url)}" placeholder="https://isuite.votre-cabinet.fr/cnx1225" autocomplete="off" spellcheck="false" aria-describedby="url-h" required><p class="h" id="url-h">Ouvrez ACD dans votre navigateur et copiez toute l’adresse de la page.</p>
<fieldset><legend>Ce que vous voulez ouvrir</legend><label class="w"><input type="radio" name="way" value="key"${user ? '' : ' checked'}><span>Un seul dossier, avec une clé API</span></label><label class="w"><input type="radio" name="way" value="user" id="w-user"${user ? ' checked' : ''}><span>Plusieurs dossiers, avec un utilisateur API</span></label></fieldset>
<div class="k"><label for="key">Clé API</label><input id="key" name="key" type="password" autocomplete="off" aria-describedby="key-h"><p class="h" id="key-h">Dans le portail client d’ACD : icône du profil, puis « Mes clés API ».</p></div>
<div class="u"><label for="user">Identifiant de l’utilisateur API</label><input id="user" name="user" type="text" value="${esc(typed.user)}" autocomplete="off" spellcheck="false"><label for="password">Son mot de passe</label><input id="password" name="password" type="password" autocomplete="new-password"></div>
<button class="b">Connecter</button><ul><li>Votre clé n’est pas enregistrée sur notre serveur.</li><li>Ce que l’IA lit est transmis à son éditeur, sous votre compte.</li><li>Vous reviendrez ensuite sur ${local ? 'l’application de votre ordinateur' : `<b>${esc(redirect)}</b>`}. Si vous n’avez pas lancé cette connexion vous-même, fermez cette page.</li></ul></form>
<p class="h" style="margin-top:18px">En vous connectant, vous acceptez les <a href="/confidentialite" target="_blank" rel="noopener">conditions sur les données</a>. Service indépendant, sans lien avec la société ACD.</p>`);
};

const home = url => {
  const mcp = `${url}/mcp`, claude = `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=ACD&connectorUrl=${encodeURIComponent(mcp)}`;
  return page('Connecter votre ACD à une IA', `<h1>Connecter votre ACD à une IA</h1><p class="g">Rien à installer. Préparez votre code d’accès, l’adresse de votre ACD et une clé API.</p>
<div class="card"><h2 style="margin-top:0">Avec Claude</h2><p>Le bouton ouvre Claude avec tout déjà rempli. Cliquez sur « Ajouter », puis sur « Connecter ».</p><a class="b" href="${esc(claude)}">Ajouter à Claude</a></div>
<h2>Avec une autre IA</h2><p>Donnez-lui cette adresse :</p><code>${esc(mcp)}</code><div style="margin-top:20px">
<details><summary>ChatGPT</summary><p>Il faut une offre Business, Enterprise ou Edu, et un compte administrateur.</p><ol><li>Ouvrez les plugins, cliquez sur « + », puis ajoutez un serveur MCP personnalisé.</li><li>Nommez-le ACD, collez l’adresse et choisissez OAuth.</li><li>Remplissez la page qui s’ouvre.</li></ol></details>
<details><summary>Mistral</summary><p>Il faut un compte administrateur.</p><ol><li>Ouvrez les connecteurs et ajoutez un connecteur MCP personnalisé.</li><li>Nommez-le ACD, collez l’adresse, puis cliquez sur « Connecter ».</li><li>Remplissez la page qui s’ouvre.</li></ol></details>
<details><summary>Microsoft Copilot Studio</summary><ol><li>Dans votre agent, ajoutez un outil de type Model Context Protocol.</li><li>Collez l’adresse et choisissez OAuth 2.0, découverte dynamique.</li><li>Créez la connexion et remplissez la page qui s’ouvre.</li></ol></details></div>
<h2>Où trouver la clé API</h2><p>Dans le portail client d’ACD : icône du profil, puis « Mes clés API ». Une clé ouvre un seul dossier. Pour couper l’accès, supprimez-la au même endroit.</p>
<h2>Première question à poser</h2><code style="font-family:inherit;font-weight:500">Fais la revue de ce dossier avant la clôture.</code>
<p class="g" style="margin-top:28px">Pas encore de code d’accès ? <a href="${CONTACT}">Prenez rendez-vous</a>. <a href="/confidentialite">Vos données</a>.</p>`, '620px');
};

const privacy = () => page('Vos données', `<h1>Vos données</h1><p class="g">Ces conditions couvrent le connecteur en ligne. Elles valent contrat de sous-traitance au sens de l’article 28 du RGPD.</p>
<h2>Qui fait quoi</h2><p>Votre cabinet décide des dossiers à ouvrir et des questions à poser. Maxence Lobry EI (SIRET 942 130 162 00020, 2 square Chardin, 78150 Le Chesnay-Rocquencourt) fait fonctionner le connecteur pour lui, et seulement pour cela.</p>
<h2>Ce qui passe par le connecteur</h2><p>Les données comptables que l’IA demande pour vous répondre : comptes, écritures, factures, noms de clients, de fournisseurs ou de salariés. L’accès est en lecture seule.</p>
<h2>Ce qui est conservé</h2><ul style="font-size:16px"><li>Aucune donnée comptable n’est écrite sur le disque du serveur.</li><li>Votre clé ou votre mot de passe ACD voyage chiffré dans la connexion de votre IA. Le serveur le garde en mémoire tant qu’il sert, puis une vingtaine de minutes.</li><li>Un rapport ou un FEC à télécharger reste en mémoire quinze minutes.</li><li>Le journal technique garde l’heure et l’adresse IP des appels, quatorze jours, sans leur contenu.</li></ul>
<h2>Qui d’autre voit ces données</h2><p>L’éditeur de l’IA que vous avez choisie (Anthropic, OpenAI, Mistral ou Microsoft) reçoit ce qu’elle lit, selon votre contrat avec lui. Vérifiez-le au regard du secret professionnel avant d’ouvrir un vrai dossier. Le serveur est loué chez OVH, à Gravelines, en France. Aucun autre prestataire n’intervient, et vous serez prévenu avant tout changement.</p>
<h2>Sécurité</h2><p>Les échanges sont chiffrés sur tout le trajet, de votre IA au serveur et du serveur à votre ACD. Chaque cabinet a son code, qui peut être coupé à tout moment. En cas d’incident touchant vos données, vous êtes prévenu dans les 48 heures.</p>
<h2>Vos droits et la fin du service</h2><p>Toutes les informations nécessaires pour contrôler ces engagements vous sont données sur demande, et le code du connecteur est <a href="https://github.com/maxencelobry/mcp-acd">public</a>. Si une personne exerce ses droits, vous recevez l’aide utile pour lui répondre. Pour arrêter, supprimez la clé dans ACD et demandez la coupure du code : il ne reste alors rien à effacer.</p>
<h2>Limites</h2><p>L’IA peut se tromper. Ses réponses sont des pistes que le cabinet vérifie, et ne remplacent pas son travail. Service indépendant, sans lien avec la société ACD.</p>
<p style="margin-top:28px">Une question : <a href="mailto:maxencelobryz@gmail.com">maxencelobryz@gmail.com</a></p>`, '660px');

export const hostedPages = { signIn, home, privacy, notice: (title, text) => page(title, `<h1>${esc(title)}</h1><p class="g">${esc(text)}</p>`) };
