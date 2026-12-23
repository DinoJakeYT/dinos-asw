// Godot 4, run headless: new projects, error checks and short test runs.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WIN = process.platform === 'win32';

function find(set) {
  if (set && fs.existsSync(set)) return set;
  for (const name of ['godot', 'godot4']) {
    try {
      const found = execFileSync(WIN ? 'where.exe' : 'which', [name], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/)[0].trim();
      if (found) return found;
    } catch {}
  }
  return null;
}

const projectFile = name => `config_version=5

[application]
config/name="${name}"
run/main_scene="res://main.tscn"
`;
const SCENE = `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://main.gd" id="1"]

[node name="Main" type="Node2D"]
script = ExtResource("1")
`;
const SCRIPT = `extends Node2D

func _ready() -> void:
\tprint("Game started")
`;

export default function activate(app) {
  const exe = () => {
    const found = find(app.getSetting('path'));
    if (!found) throw new Error('Godot wasn\'t found. The user can get it from godotengine.org and set where it is in the Plugins tab, under Godot.');
    return found;
  };
  app.status(find(app.getSetting('path')) ? `Found ${find(app.getSetting('path'))}` : 'Godot wasn\'t found: set where it is below.');

  const run = (args, cwd) => new Promise((resolve, reject) => {
    execFile(exe(), args, { cwd, windowsHide: true, timeout: 180000, maxBuffer: 20e6 }, (err, stdout, stderr) => {
      const out = `${stdout}\n${stderr}`.trim();
      if (err) reject(new Error(`Godot failed:\n${out.slice(-5000) || err.message}`));
      else resolve(out);
    });
  });
  const needProject = cwd => {
    if (!fs.existsSync(path.join(cwd, 'project.godot'))) throw new Error('There is no project.godot here yet. Use the new_project tool first.');
  };
  const report = out => {
    const bad = out.split(/\r?\n/).filter(l => /SCRIPT ERROR|Parse Error|^ERROR:|^\s+at: /.test(l));
    return bad.length ? `Godot reported errors:\n${bad.slice(0, 40).join('\n')}` : `No errors.\n${out.slice(-2000)}`;
  };

  app.registerTool({
    name: 'new_project',
    description: 'Create a small Godot 4 project (project.godot, main.tscn, main.gd) in the project folder. Keeps files that already exist.',
    parameters: { type: 'object', properties: { name: { type: 'string', description: 'The game\'s name' } }, required: ['name'] },
    async run({ name }, { cwd }) {
      const title = String(name || 'Game').replace(/["\\\r\n]/g, '').slice(0, 60);
      const made = [];
      for (const [file, text] of [['project.godot', projectFile(title)], ['main.tscn', SCENE], ['main.gd', SCRIPT]]) {
        const to = path.join(cwd, file);
        if (!fs.existsSync(to)) { fs.writeFileSync(to, text); made.push(file); }
      }
      return made.length ? `Created ${made.join(', ')}. Edit main.gd, then use the check tool.` : 'The project files were already there.';
    },
  });

  app.registerTool({
    name: 'check',
    description: 'Import the Godot project and run it for a moment without a window, and report script and scene errors. Use it after changing files.',
    parameters: { type: 'object', properties: {} },
    async run(_args, { cwd }) {
      needProject(cwd);
      const imported = await run(['--headless', '--path', cwd, '--import'], cwd);
      const played = await run(['--headless', '--path', cwd, '--quit-after', '120'], cwd);
      return report(`${imported}\n${played}`);
    },
  });
}
