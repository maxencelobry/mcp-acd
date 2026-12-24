// The firms allowed on a hosted server. The code is shown once: only its print is kept.
//   node firm.mjs <file> add "Cabinet Dupont" [https://isuite.dupont.fr/cnx1225] [days]   the code then opens that ACD only, and ends by itself
//   node firm.mjs <file> until <id> <days | always>   from today
//   node firm.mjs <file> brand <id> [logo.png|.jpg] [#rrggbb]   what its client reports carry
//   node firm.mjs <file> block | unblock <id> <code> [code…]   client files no assistant may open, nor see in the list
//   node firm.mjs <file> only <id> <claude|chatgpt|mistral|copilot|local…> | all   the assistants the firm accepts
//   node firm.mjs <file> payroll | documents <id> <on|off>   payroll files are off until asked for
//   node firm.mjs <file> list
//   node firm.mjs <file> renew <id>   a new code; everyone signed in with the old one is out
//   node firm.mjs <file> remove <id>
import { chmodSync, chownSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { AIS, newCode, newFirm, renewed } from '../server/hosted.js';
import { readRules, sameCode } from '../server/rules.js';

const [file, action, value, ...more] = process.argv.slice(2), address = more.find(x => !/^\d+$/.test(x)), days = more.find(x => /^\d+$/.test(x));
const firms = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
// The server runs under another account: the file keeps the owner and the rights it was given.
const save = list => {
  const was = existsSync(file) ? statSync(file) : null;
  writeFileSync(`${file}.new`, `${JSON.stringify(list, null, 1)}\n`);
  let kept = Boolean(was);
  try { if (was && process.platform !== 'win32') chownSync(`${file}.new`, was.uid, was.gid); } catch { kept = false; /* not ours to give: readable, or the server would let nobody in */ }
  chmodSync(`${file}.new`, kept ? was.mode & 0o777 : 0o644);
  renameSync(`${file}.new`, file);
};
if (file && action === 'add' && value?.trim()) {
  const code = newCode();
  let firm;
  try { firm = newFirm(value.trim(), code, address?.trim(), days && Number(days)); } catch (e) { console.error(e.message); process.exit(1); }
  save([...firms, firm]);
  console.log(`${firm.name}\nCode d’accès : ${code}\nRéservé à : ${firm.acd ?? 'aucune adresse, il marche avec n’importe quel ACD'}\nValable : ${firm.until ? `jusqu’au ${firm.until} inclus` : 'sans limite'}\nIdentifiant, pour le couper : ${firm.id}`);
} else if (file && ['block', 'unblock'].includes(action) && more.length && firms.some(f => f.id === value)) {
  const codes = more.flatMap(x => x.split(/[,;]/)).map(sameCode).filter(Boolean), was = firms.find(f => f.id === value).blocked ?? [];
  const blocked = action === 'block' ? [...new Set([...was, ...codes])] : was.filter(c => !codes.includes(c));
  save(firms.map(f => (f.id === value ? { ...f, blocked } : f)));
  console.log(blocked.length ? `Dossiers fermés à l’IA : ${blocked.join(', ')}\nVérifiez avec le cabinet que ce sont bien les codes de ses dossiers.\nAvec un utilisateur API, les documents, la paie, les missions, les contacts et les factures du cabinet se ferment aussi : ACD n’y dit pas à quel dossier ils appartiennent.` : 'Aucun dossier fermé.');
} else if (file && action === 'only' && more.length && (more[0] === 'all' || more.every(x => Object.hasOwn(AIS, x))) && firms.some(f => f.id === value)) {
  const only = more[0] === 'all' ? undefined : [...new Set(more)];
  save(firms.map(f => (f.id === value ? { ...f, only } : f)));
  console.log(only ? `IA acceptées : ${only.map(x => AIS[x]).join(', ')}. Les autres sont coupées. Une IA acceptée connectée avant la version 0.3.3 devra se reconnecter.` : 'Toutes les IA sont acceptées.');
} else if (file && ['payroll', 'documents'].includes(action) && ['on', 'off'].includes(more[0]) && firms.some(f => f.id === value)) {
  save(firms.map(f => (f.id === value ? { ...f, [action]: more[0] === 'on' } : f)));
  console.log(`${action === 'payroll' ? 'Fichiers de paie' : 'Documents'} : ${more[0] === 'on' ? 'ouverts' : 'fermés'}.`);
} else if (file && action === 'list') {
  const said = f => { const r = readRules({ ...f, payroll: Boolean(f.payroll) }); return [r.blocked.size && `fermés : ${[...r.blocked].join(', ')}`, f.only && `IA : ${f.only.join(', ')}`, r.payroll && 'paie ouverte', !r.documents && 'documents fermés'].filter(Boolean).map(x => `  [${x}]`).join(''); };
  for (const f of firms) console.log(`${f.id}  ${f.since}  ${f.until ? `fin ${f.until}` : 'sans fin       '}  ${f.name}  ${f.acd ?? '(toutes adresses)'}${said(f)}`);
  if (!firms.length) console.log('Aucun cabinet.');
} else if (file && action === 'renew' && firms.some(f => f.id === value)) {
  const code = newCode();
  save(firms.map(f => (f.id === value ? renewed(f, code) : f)));
  console.log(`Nouveau code d’accès : ${code}\nL’ancien ne marche plus, et toutes les IA du cabinet doivent se reconnecter.`);
} else if (file && action === 'remove' && firms.some(f => f.id === value)) {
  save(firms.filter(f => f.id !== value));
  console.log('Accès coupé.');
} else if (file && action === 'until' && firms.some(f => f.id === value) && (more[0] === 'always' || days > 0)) {
  const until = more[0] === 'always' ? undefined : newFirm('-', '-', undefined, Number(days)).until;
  save(firms.map(f => (f.id === value ? { ...f, until } : f)));
  console.log(until ? `Valable jusqu’au ${until} inclus.` : 'Valable sans limite.');
} else if (file && action === 'brand' && firms.some(f => f.id === value)) {
  const picture = more.find(x => /\.(png|jpe?g)$/i.test(x)), color = more.find(x => /^#[0-9a-f]{6}$/i.test(x)), f = firms.find(x => x.id === value);
  const logo = picture && `data:image/${/png$/i.test(picture) ? 'png' : 'jpeg'};base64,${readFileSync(picture).toString('base64')}`;
  if (logo?.length > 400_000) { console.error('Logo trop lourd : 300 Ko au plus.'); process.exit(1); }
  save(firms.map(x => (x.id === value ? { ...x, brand: { name: f.name, ...f.brand, ...(logo ? { logo } : {}), ...(color ? { color } : {}) } } : x)));
  console.log('Rapports au nom du cabinet : enregistré.');
} else { console.error('Usage: node firm.mjs <file> add "<name>" [ACD address] [days] | until <id> <days|always> | brand <id> [logo] [#rrggbb] | block|unblock <id> <code…> | only <id> <claude|chatgpt|mistral|copilot|local…|all> | payroll|documents <id> <on|off> | list | renew <id> | remove <id>'); process.exit(1); }
