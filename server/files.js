// Files go in and out of one folder, chosen in the settings: a document's text could otherwise talk the model into
// sending any file of the computer to ACD, or into overwriting one.
import { appendFile, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { AcdError } from './acd.js';

const MAX = 25 * 1024 * 1024;

async function root(folder) {
  if (!folder) throw new AcdError('No exchange folder: choose one in the settings (ACD_FOLDER), then restart Claude.');
  await mkdir(folder, { recursive: true });
  return realpath(folder);
}

export async function readShared(folder, name) {
  const dir = await root(folder);
  if (name !== basename(name) || /[\\/:]/.test(name) || /^\.+$/.test(name)) throw new AcdError('Give a file name only: the file must sit in the exchange folder.');
  let path;
  try { path = await realpath(join(dir, name)); } catch { throw new AcdError(`"${name}" is not in the exchange folder.`); }
  if (dirname(path) !== dir) throw new AcdError('This file is a link to somewhere else: put the file itself in the exchange folder.');
  const s = await stat(path);
  if (!s.isFile() || s.size > MAX) throw new AcdError('Not a file, or larger than 25 MB.');
  return readFile(path);
}

export async function saveShared(folder, name, bytes) {
  const dir = await root(folder), clean = basename(String(name)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'document';
  const ext = extname(clean), stem = clean.slice(0, clean.length - ext.length);
  for (let i = 0; i < 1000; i++) {
    const path = join(dir, i ? `${stem} (${i})${ext}` : clean);
    try { await writeFile(path, bytes, { flag: 'wx' }); return path; } catch (e) { if (e.code !== 'EEXIST') throw new AcdError('The exchange folder cannot be written to.'); }
  }
  throw new AcdError('Too many files with this name in the exchange folder.');
}

/** What was written to ACD, one line each, kept on the firm's own computer. */
export async function logWrite(folder, record) {
  if (!folder) return false;
  try { await appendFile(join(await root(folder), 'mcp-acd-writes.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`); return true; } catch { return false; }
}
