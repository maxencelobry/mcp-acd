// The firms allowed on a hosted server. The code is shown once: only its print is kept.
//   node firm.mjs <file> add "Cabinet Dupont" [https://isuite.dupont.fr/cnx1225]   the code then opens that ACD only
//   node firm.mjs <file> list
//   node firm.mjs <file> remove <id>
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { newCode, newFirm } from '../server/hosted.js';

const [file, action, value, address] = process.argv.slice(2);
const firms = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
const save = list => { writeFileSync(`${file}.new`, `${JSON.stringify(list, null, 1)}\n`); chmodSync(`${file}.new`, 0o644); /* the server runs under another account, whatever the umask here */ renameSync(`${file}.new`, file); };
if (file && action === 'add' && value?.trim()) {
  const code = newCode();
  let firm;
  try { firm = newFirm(value.trim(), code, address?.trim()); } catch (e) { console.error(e.message); process.exit(1); }
  save([...firms, firm]);
  console.log(`${firm.name}\nCode d’accès : ${code}\nRéservé à : ${firm.acd ?? 'aucune adresse, il marche avec n’importe quel ACD'}\nIdentifiant, pour le couper : ${firm.id}`);
} else if (file && action === 'list') {
  for (const f of firms) console.log(`${f.id}  ${f.since}  ${f.name}  ${f.acd ?? '(toutes adresses)'}`);
  if (!firms.length) console.log('Aucun cabinet.');
} else if (file && action === 'remove' && firms.some(f => f.id === value)) {
  save(firms.filter(f => f.id !== value));
  console.log('Accès coupé.');
} else { console.error('Usage: node firm.mjs <file> add "<name>" [ACD address] | list | remove <id>'); process.exit(1); }
