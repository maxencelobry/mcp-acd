// The firms allowed on a hosted server. The code is shown once: only its print is kept.
//   node firm.mjs <file> add "Cabinet Dupont" [https://isuite.dupont.fr/cnx1225] [days]   the code then opens that ACD only, and ends by itself
//   node firm.mjs <file> until <id> <days | always>   from today
//   node firm.mjs <file> brand <id> [logo.png|.jpg] [#rrggbb]   what its client reports carry
//   node firm.mjs <file> list
//   node firm.mjs <file> remove <id>
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { newCode, newFirm } from '../server/hosted.js';

const [file, action, value, ...more] = process.argv.slice(2), address = more.find(x => !/^\d+$/.test(x)), days = more.find(x => /^\d+$/.test(x));
const firms = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
const save = list => { writeFileSync(`${file}.new`, `${JSON.stringify(list, null, 1)}\n`); chmodSync(`${file}.new`, 0o644); /* the server runs under another account, whatever the umask here */ renameSync(`${file}.new`, file); };
if (file && action === 'add' && value?.trim()) {
  const code = newCode();
  let firm;
  try { firm = newFirm(value.trim(), code, address?.trim(), days && Number(days)); } catch (e) { console.error(e.message); process.exit(1); }
  save([...firms, firm]);
  console.log(`${firm.name}\nCode d’accès : ${code}\nRéservé à : ${firm.acd ?? 'aucune adresse, il marche avec n’importe quel ACD'}\nValable : ${firm.until ? `jusqu’au ${firm.until} inclus` : 'sans limite'}\nIdentifiant, pour le couper : ${firm.id}`);
} else if (file && action === 'list') {
  for (const f of firms) console.log(`${f.id}  ${f.since}  ${f.until ? `fin ${f.until}` : 'sans fin       '}  ${f.name}  ${f.acd ?? '(toutes adresses)'}`);
  if (!firms.length) console.log('Aucun cabinet.');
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
} else { console.error('Usage: node firm.mjs <file> add "<name>" [ACD address] [days] | until <id> <days|always> | brand <id> [logo] [#rrggbb] | list | remove <id>'); process.exit(1); }
