// Blender, run in the background (no window): scripts that build models, and pictures of the result.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === 'win32';

function find(set) {
  if (set && fs.existsSync(set)) return set;
  try {
    const found = execFileSync(WIN ? 'where.exe' : 'which', ['blender'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/)[0].trim();
    if (found) return found;
  } catch {}
  if (!WIN) return null;
  const base = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Blender Foundation');
  try {
    return fs.readdirSync(base).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map(d => path.join(base, d, 'blender.exe')).find(f => fs.existsSync(f)) || null;
  } catch {
    return null;
  }
}

function inProject(cwd, file) {
  const abs = path.resolve(cwd, String(file || ''));
  const rel = path.relative(cwd, abs);
  if (!file || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('The file must be inside the project folder.');
  return abs;
}

export default function activate(app) {
  const blender = () => {
    const exe = find(app.getSetting('path'));
    if (!exe) throw new Error('Blender isn\'t installed (or set where it is in the Plugins tab, under Blender).');
    return exe;
  };
  app.status(find(app.getSetting('path')) ? `Found ${find(app.getSetting('path'))}` : 'Blender wasn\'t found on this PC.');

  const run = (args, cwd) => new Promise((resolve, reject) => {
    execFile(blender(), args, { cwd, windowsHide: true, timeout: 600000, maxBuffer: 20e6 }, (err, stdout, stderr) => {
      const out = `${stdout}\n${stderr}`.trim().slice(-5000);
      if (err) reject(new Error(`Blender failed:\n${out || err.message}`));
      else resolve(out);
    });
  });
  const BASE = ['--background', '--factory-startup', '-noaudio', '--python-exit-code', '1'];

  app.registerTool({
    name: 'run_script',
    description: 'Run a Python (bpy) script from the project folder in Blender, in the background. Write the script file first. Save your work from the script (bpy.ops.wm.save_as_mainfile, or export .glb). Returns what it printed.',
    parameters: { type: 'object', properties: { file: { type: 'string', description: 'The .py script, relative to the project folder' } }, required: ['file'] },
    async run({ file }, { cwd }) {
      const abs = inProject(cwd, file);
      if (!fs.existsSync(abs)) throw new Error(`${file} doesn't exist. Write it first.`);
      return run([...BASE, '--python', abs], cwd);
    },
  });

  app.registerTool({
    name: 'render',
    description: 'Render a picture (PNG) of a .blend, .glb, .gltf, .obj, .fbx or .stl file in the project folder, so you can check what the model looks like.',
    parameters: { type: 'object', properties: { file: { type: 'string', description: 'The model file, relative to the project folder' } }, required: ['file'] },
    async run({ file }, { cwd }) {
      const abs = inProject(cwd, file);
      const models = fs.readdirSync(cwd).filter(f => /\.(blend|glb|gltf|obj|fbx|stl)$/i.test(f));
      const hint = models.length ? ` Call it like this: {"file": "${models[0]}"}. No script is needed.` : ' Make the model first with a script and the run_script tool.';
      if (!/\.(blend|glb|gltf|obj|fbx|stl)$/i.test(abs)) throw new Error(`${file} isn't a model file.${hint}`);
      if (!fs.existsSync(abs)) throw new Error(`${file} doesn't exist.${hint}`);
      const out = abs.replace(/\.[^.]+$/, '') + '-render.png';
      fs.rmSync(out, { force: true });
      const log = await run([...BASE, '--python', path.join(HERE, 'render.py'), '--', abs, out], cwd);
      if (!fs.existsSync(out)) throw new Error(`No picture was made:\n${log.slice(-1500)}`);
      return `Saved ${path.relative(cwd, out).replace(/\\/g, '/')}. Open that image to look at it.`;
    },
  });
}
