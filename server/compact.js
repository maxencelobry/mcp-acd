// Every character an assistant reads is paid for by the user, and again at each turn of the conversation. So a list says
// the name of its fields once, what all its rows share once, and nothing about what is empty. No figure is touched.

const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const empty = v => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
export const WIDEST = 12; // beyond, a reader loses count of the columns and takes one figure for another

/** One row without its nesting, { a: { b: 1 } } as { "a.b": 1 }; null when it holds a list of its own that must stay one. */
function flat(row, before = '', out = {}) {
  for (const [k, v] of Object.entries(row)) {
    if (plain(v)) { if (!flat(v, `${before}${k}.`, out)) return null; } else if (Array.isArray(v) && v.some(x => x !== null && typeof x === 'object')) return null; else if (!empty(v)) out[before + k] = v;
  }
  return out;
}
// The separator cannot be left inside a label: the columns after it would shift.
const cell = v => (empty(v) ? '' : (Array.isArray(v) ? v.join(', ') : String(v)).replace(/\|/g, '/').replace(/\s+/g, ' '));

function table(list) {
  const rows = list.map(x => flat(x));
  if (rows.includes(null)) return null;
  const all = [...new Set(rows.flatMap(r => Object.keys(r)))], shared = rows.length > 2 ? all.filter(c => rows.every(r => Object.hasOwn(r, c) && cell(r[c]) === cell(rows[0][c]))) : [], own = all.filter(c => !shared.includes(c));
  if (!own.length) return null;
  const everyRow = shared.length ? { everyRow: Object.fromEntries(shared.map(c => [c, rows[0][c] === 0 ? '0' : rows[0][c]])) } : {}; // a zero is said: index.js drops the bare ones
  if (own.length > WIDEST) return { ...everyRow, rows: rows.map(r => Object.fromEntries(own.filter(c => Object.hasOwn(r, c)).map(c => [c, r[c]]))) };
  return { ...everyRow, columns: own.join('|'), rows: rows.map(r => own.map(c => cell(r[c])).join('|')) };
}

/** An answer as the assistant gets it. Lists of three objects or more become tables, at any depth. */
export function pack(v) {
  if (Array.isArray(v)) return (v.length > 2 && v.every(plain) && table(v)) || v.map(pack);
  if (!plain(v)) return v;
  // The lines of an income statement, each with the same figures, are a table too: its first column is their name.
  const lines = Object.entries(v), keys = plain(lines[0]?.[1]) && Object.keys(lines[0][1]);
  if (lines.length > 3 && keys?.length > 1 && lines.every(([, x]) => plain(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k) && !(x[k] !== null && typeof x[k] === 'object')))) return { columns: ['line', ...keys].join('|'), rows: lines.map(([k, x]) => [k, ...keys.map(c => cell(x[c]))].join('|')) };
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x)]));
}
