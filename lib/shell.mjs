// File names that Dinos ASW itself puts into shell commands, and the names of the programs it builds.
// No Electron here, so it can be tested on its own.
import fs from 'node:fs';
import path from 'node:path';

const SOURCE_EXT = /\.(c|cc|cpp|cxx|h|hh|hpp|hxx|py|js|mjs|cjs|ts)$/i;

// shell: 'posix' (bash, Git Bash) or 'powershell'
export function shellQuote(name, shell = 'posix') {
  const s = String(name).startsWith('-') ? `./${name}` : String(name);   // not read as an option
  if (/^[\w./-]+$/.test(s)) return s;
  // PowerShell also treats the curly quotes as single quotes
  return shell === 'powershell' ? `'${s.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'` : `'${s.replace(/'/g, "'\\''")}'`;
}

// What to call the program built in cwd: ".exe" only on Windows, and never a source file or a folder.
export function outputName(cwd, name, { windows = process.platform === 'win32' } = {}) {
  const wanted = (windows ? String(name) : String(name).replace(/\.exe$/i, '')) || 'game';
  const ext = /\.exe$/i.exec(wanted)?.[0] || '';
  const stem = wanted.slice(0, wanted.length - ext.length);
  const taken = n => {
    if (SOURCE_EXT.test(n)) return true;
    try { return fs.statSync(path.resolve(cwd, n)).isDirectory(); } catch { return false; }
  };
  let out = wanted;
  for (let i = 1; taken(out); i++) out = `${stem}-app${i > 1 ? i : ''}${ext}`;
  return out;
}
