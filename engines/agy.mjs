// Gemini subscription engine: Google's Antigravity CLI (`agy`), signed in with a Google AI Pro/Ultra plan.
// Runs headless with streaming JSON events (agy -p ... --output-format stream-json).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findAgy, cleanEnv } from '../lib/config.mjs';
import { MEMORY_DIR } from '../lib/memory.mjs';
import { codexServer } from '../lib/teams.mjs';

// headless agy can't stop to ask, so "ask" works like "edits". Its "auto" mode runs commands in a sandbox
// and refuses anything outside the project ("permission check failed for unsandboxed ..."), so "Always allow"
// and "Full access" skip its permission checks instead, the way those two settings mean in Dinos ASW.
const MODE = { readonly: 'plan', ask: 'accept-edits', edits: 'accept-edits' };
const SKIP = new Set(['always', 'full']);

// agy tool names -> the card names Dinos ASW already knows how to draw (unknown tools show as they are)
function toCard(name = '', p = {}) {
  const file = p.Path || p.AbsolutePath || p.TargetFile || p.FilePath || p.file_path || p.path;
  switch (name) {
    case 'call_mcp_tool': return { name: `mcp__${p.ServerName}__${p.ToolName}`, input: p.Arguments || {} };   // Dinos ASW's own tools (delegate, create_team...)
    case 'run_command': return { name: 'Bash', input: { command: p.CommandLine || p.command } };
    case 'write_to_file':
    case 'write_file': return { name: 'Write', input: { file_path: file, content: p.CodeContent || p.content } };
    case 'replace_file_content':
    case 'multi_replace_file_content':
    case 'replace': return { name: 'Edit', input: { file_path: file, old_string: p.TargetContent || p.old_string, new_string: p.ReplacementContent || p.new_string } };
    case 'view_file':
    case 'read_file': return { name: 'Read', input: { file_path: file } };
    case 'list_dir':
    case 'list_directory': return { name: 'LS', input: { path: p.DirectoryPath || p.path } };
    case 'grep_search': return { name: 'Grep', input: { pattern: p.Query || p.pattern } };
    case 'find_by_name': return { name: 'Glob', input: { pattern: p.Pattern || p.pattern } };
    case 'search_web': return { name: 'WebSearch', input: { query: p.query || p.Query } };
    case 'read_url_content': return { name: 'WebFetch', input: { url: p.Url || p.url } };
    default: return { name, input: p };
  }
}

// agy reads MCP servers from <project>/.agents/mcp_config.json (it has no per-run option for them).
// Dinos ASW adds its own server for the turn and puts the file back as it was afterwards. The bridge address
// and token travel in the environment, never in the file.
const configs = new Map();   // project folder -> { count, original } (turns can overlap in one folder)

function addHatchServer(cwd, config) {
  const file = path.join(cwd, '.agents', 'mcp_config.json');
  let entry = configs.get(cwd);
  if (!entry) {
    let original = null;
    try { original = fs.readFileSync(file, 'utf8'); } catch {}
    entry = { count: 0, original };
    configs.set(cwd, entry);
  }
  entry.count++;
  let json = {};
  try { json = JSON.parse(entry.original || '{}'); } catch {}
  json.mcpServers = { ...json.mcpServers, hatch: { command: config.command, args: config.args, env: { ELECTRON_RUN_AS_NODE: '1' }, timeoutSeconds: 4 * 3600 } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json, null, 2));
  return () => {
    if (--entry.count > 0) return;
    configs.delete(cwd);
    try {
      if (entry.original !== null) fs.writeFileSync(file, entry.original);
      else { fs.rmSync(file, { force: true }); fs.rmdirSync(path.dirname(file)); }
    } catch {}
  };
}

const text = v => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v));

export async function run(ctx) {
  const { chat, model, permission } = ctx;
  const exe = findAgy();
  if (!exe) {
    throw new Error('The Antigravity CLI (agy) is not installed. Install it from antigravity.google, then sign in under Settings > Accounts.');
  }

  const resuming = !!ctx.sessionId;
  // agy has no separate system-prompt option, so the shared instructions lead the first message
  const prompt = resuming ? ctx.text : `<instructions>\n${ctx.instructions}\n</instructions>\n\n${ctx.text}`;
  const args = ['-p', prompt, '--output-format', 'stream-json',
    ...(!ctx.noEdits && SKIP.has(permission) ? ['--dangerously-skip-permissions'] : ['--mode', ctx.noEdits ? 'plan' : MODE[permission] || 'accept-edits']),
    '--add-dir', MEMORY_DIR,
    ...(resuming ? ['--conversation', ctx.sessionId] : []),
    ...(model ? ['--model', model] : [])];

  // leads get Dinos ASW's own tools (delegate, propose_skill, create_team) from the same small MCP server Claude and Codex use
  const hatch = ctx.team || ctx.proposeSkill || ctx.createTeam || ctx.pluginTools?.length ? await codexServer(ctx) : null;
  const undo = hatch ? addHatchServer(chat.cwd, hatch.config) : null;
  if (hatch) args.push('--settings', JSON.stringify({ permissions: { allow: ['mcp(hatch/*)'] } }));

  const proc = spawn(exe, args, { cwd: chat.cwd, env: { ...cleanEnv(), ...(hatch ? hatch.config.env : {}) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.on('close', () => { undo?.(); hatch?.close(); });
  ctx.signal.addEventListener('abort', () => proc.kill());
  ctx.activity?.('Thinking');

  let reply = -1;          // item index of the reply currently streaming
  let stderr = '';
  let failed = false;
  const tools = new Map(); // step_index -> true once its card is shown
  proc.stderr.on('data', d => { stderr += d; });

  const onEvent = e => {
    if (e.event === 'init') {
      if (e.conversation_id) ctx.setSession(e.conversation_id);
    } else if (e.event === 'step_update') {
      const s = e.step_update || {};
      if (s.conversation_id) ctx.setSession(s.conversation_id);
      if (s.step_type === 'agent_response') {
        if (s.text_delta) {
          ctx.activity?.('Writing a reply');
          if (reply < 0) reply = ctx.addItem({ type: 'assistant', text: '' });
          ctx.appendText(reply, s.text_delta);
        }
      } else if (s.step_type === 'tool') {
        const info = s.tool_info || {};
        const id = `agy-${s.step_index}`;
        if (!tools.has(id)) {
          reply = -1;
          tools.set(id, true);
          const card = toCard(s.tool_name || info.name, info.parameters);
          ctx.addItem({ type: 'tool', id, status: 'running', ...card });
          ctx.activity?.(card.input?.command ? `Running: ${String(card.input.command).slice(0, 70)}` : `Using ${card.name}`);
        }
        if (s.state === 'DONE' || s.state === 'ERROR') {
          ctx.activity?.('Thinking');
          ctx.toolResult(id, info.error?.message || text(info.output), !!info.error || s.state === 'ERROR');
        }
      }
    } else if (e.event === 'result') {
      const r = e.result || {};
      const u = r.usage || {};
      ctx.reportUsage({ input: u.input_tokens || 0, output: u.output_tokens || 0, cached: u.cache_read_tokens || 0, cost: 0 });
      if (r.status && r.status !== 'SUCCESS' && !failed) {
        failed = true;
        ctx.fail(r.error?.message || r.error || `Gemini stopped (${r.status}).`);
      }
    }
  };

  let buf = '';
  proc.stdout.on('data', d => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('{')) continue;
      try { onEvent(JSON.parse(line)); } catch {}
    }
  });

  const code = await new Promise(resolve => proc.on('close', resolve));
  if (ctx.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  if (code !== 0 && !failed) {
    const msg = stderr.split('\n').map(s => s.trim()).filter(Boolean).slice(-3).join('\n');
    ctx.fail(/auth/i.test(msg) ? 'Sign in to Gemini under Settings > Accounts.' : msg || `Gemini exited with code ${code}.`);
  }
}
