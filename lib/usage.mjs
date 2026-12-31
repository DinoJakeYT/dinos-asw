// Usage and limits: what each turn used, plus the live plan/credit limits each service exposes.
//   Claude subscription -> 5-hour / weekly windows (from the Claude engine)
//   ChatGPT sign-in     -> 5-hour / weekly windows (Codex writes them into its session files)
//   Gemini subscription -> 5-hour / weekly windows (`agy usage`, which spends nothing)
//   OpenRouter          -> credits used / limit (OpenRouter's key endpoint)
//   API keys            -> tokens and cost counted here, against an optional monthly budget
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { DATA_DIR, CLAUDE_EXE, settings, getKey, cleanEnv, accountEnv, baseOf, findAgy } from './config.mjs';

const USAGE_FILE = path.join(DATA_DIR, 'usage.json');
const LIMITS_FILE = path.join(DATA_DIR, 'limits.json');

let usage = { months: {}, days: {} };
let limits = { sub: null, chatgpt: null, openrouter: null, blocked: {} };
try { usage = { ...usage, ...JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')) }; } catch {}
try { limits = { ...limits, ...JSON.parse(fs.readFileSync(LIMITS_FILE, 'utf8')) }; } catch {}

const save = () => {
  fs.writeFileSync(USAGE_FILE, JSON.stringify(usage));
  fs.writeFileSync(LIMITS_FILE, JSON.stringify(limits));
};

const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);

function bump(bucket, provider, t) {
  const row = bucket[provider] ||= { turns: 0, input: 0, output: 0, cached: 0, cost: 0 };
  row.turns += 1;
  row.input += t.input || 0;
  row.output += t.output || 0;
  row.cached += t.cached || 0;
  row.cost += t.cost || 0;
}

// t: { input, output, cached, cost } - cost only for API-key providers where it's real spend
export function recordTurn(provider, t) {
  bump(usage.months[monthKey()] ||= {}, provider, t);
  bump(usage.days[dayKey()] ||= {}, provider, t);
  const days = Object.keys(usage.days).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 62))) delete usage.days[d];
  delete limits.blocked[provider];
  save();
}

export function monthCost(provider) {
  return usage.months[monthKey()]?.[provider]?.cost || 0;
}

// Returns a reason string when the user's own monthly budget should stop this provider.
export function budgetBlock(provider) {
  const budgetName = { api: 'anthropic', openrouter: 'openrouter' }[provider];
  const budget = budgetName && settings.budgets[budgetName];
  if (!settings.stopAtBudget || !budget) return null;
  const spent = provider === 'openrouter' && limits.openrouter ? limits.openrouter.monthUsage ?? monthCost(provider) : monthCost(provider);
  return spent >= budget ? `Monthly budget of $${budget} reached for this provider. Change it in Settings → Usage.` : null;
}

// ---------- limit errors ----------

const LIMIT_RE = /usage limit|rate.?limit|quota|exceeded|too many requests|\b429\b|out of credits|insufficient.?(credits|funds|balance)/i;

export function noteError(provider, message) {
  if (!LIMIT_RE.test(message || '')) return false;
  const m = /try again at ([^.]+?)\.?$/i.exec(message) || /resets? (?:at|in) ([^.]+)/i.exec(message);
  limits.blocked[provider] = { message, at: Date.now(), resetsText: m ? m[1].trim() : '' };
  save();
  return true;
}

// When a "limit reached" message is over: at the time it named ("11:03 AM", or a full date). One
// that names no time we can read is dropped after a day.
export function blockEnds({ at, resetsText }) {
  const text = String(resetsText || '').replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
  const clock = /^(\d{1,2}):(\d{2})\s*([ap])\.?m\b/i.exec(text);
  if (clock) {
    const end = new Date(at);
    end.setHours((Number(clock[1]) % 12) + (clock[3].toLowerCase() === 'p' ? 12 : 0), Number(clock[2]), 0, 0);
    return end.getTime() > at ? end.getTime() : end.getTime() + 86400e3;
  }
  const date = /\b\d{4}\b/.test(text) ? Date.parse(text) : NaN;
  return Number.isNaN(date) ? at + 86400e3 : date;
}

function dropOldBlocks() {
  const over = Object.keys(limits.blocked).filter(p => blockEnds(limits.blocked[p]) <= Date.now());
  for (const p of over) delete limits.blocked[p];
  if (over.length) save();
}

// the AIs that are at their limit right now
export function blockedNow() {
  dropOldBlocks();
  return { ...limits.blocked };
}

// ---------- Claude subscription ----------

export function noteClaudeRateLimit(info, provider = 'sub') {
  if (!info) return;
  const cur = limits[provider] ||= { windows: {} };
  cur.status = info.status;
  if (info.rateLimitType) {
    cur.windows[info.rateLimitType] = {
      pct: info.utilization != null ? Math.round(info.utilization * (info.utilization <= 1 ? 100 : 1)) : cur.windows[info.rateLimitType]?.pct ?? null,
      resetsAt: info.resetsAt ? info.resetsAt * 1000 : null,
    };
  }
  cur.updatedAt = Date.now();
  save();
}

// Asks the Claude engine for /usage without sending a message (no usage is spent).
export async function refreshClaudeLimits(provider = 'sub') {
  if (!fs.existsSync(CLAUDE_EXE)) return;
  const abort = new AbortController();
  const idle = (async function* () { await new Promise(r => abort.signal.addEventListener('abort', r)); })();
  try {
    const q = query({
      prompt: idle,
      options: { cwd: os.tmpdir(), env: { ...cleanEnv(), ...accountEnv(provider) }, pathToClaudeCodeExecutable: CLAUDE_EXE, abortController: abort, settingSources: [] },
    });
    const u = await Promise.race([
      q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 25000)),
    ]);
    if (u?.rate_limits) {
      const windows = {};
      for (const [k, v] of Object.entries(u.rate_limits)) {
        if (v && typeof v === 'object' && 'utilization' in v) {
          windows[k] = { pct: v.utilization != null ? Math.round(v.utilization) : null, resetsAt: v.resets_at ? Date.parse(v.resets_at) : null };
        }
      }
      limits[provider] = { ...(limits[provider] || {}), windows, plan: u.subscription_type || null, updatedAt: Date.now() };
      save();
    }
  } catch {
    // signed out or offline: keep the last known numbers
  } finally {
    abort.abort();
  }
}

// ---------- ChatGPT (Codex) ----------

const CODEX_SESSIONS = path.join(os.homedir(), '.codex', 'sessions');

function newestFiles(dir, n) {
  const out = [];
  const walk = d => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) out.push({ p, t: fs.statSync(p).mtimeMs });
    }
  };
  walk(dir);
  return out.sort((a, b) => b.t - a.t).slice(0, n).map(f => f.p);
}

// Codex records the plan windows in each session file; read the newest one that has them.
export function refreshCodexLimits(provider = 'chatgpt') {
  const home = accountEnv(provider).CODEX_HOME;
  for (const file of newestFiles(home ? path.join(home, 'sessions') : CODEX_SESSIONS, 12)) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"rate_limits"') || !lines[i].includes('"primary":{')) continue;
      try {
        const rl = JSON.parse(lines[i])?.payload?.rate_limits;
        if (!rl?.primary) continue;
        const win = w => w && { pct: Math.round(w.used_percent), minutes: w.window_minutes, resetsAt: w.resets_at ? w.resets_at * 1000 : null };
        limits[provider] = { windows: { five_hour: win(rl.primary), seven_day: win(rl.secondary) }, updatedAt: fs.statSync(file).mtimeMs };
        save();
        return;
      } catch {}
    }
  }
}

// ---------- Gemini (Antigravity) ----------

// agy reports what's left of each window; the meters show what's used. Only Gemini's own models are
// shown: agy's separate allowance for other companies' models would just be a second set of bars.
export function refreshAgyLimits() {
  const exe = findAgy();
  if (!exe) return Promise.resolve();
  return new Promise(resolve => execFile(exe, ['usage', '--json'], { windowsHide: true, timeout: 30000, env: cleanEnv(), cwd: os.tmpdir() }, (_err, out) => {
    try {
      const windows = {};
      for (const g of JSON.parse(out).command.data.groups.filter(g => /^gemini/i.test(g.name))) {
        for (const b of [...g.buckets].sort(x => (x.window === '5h' ? -1 : 1))) {
          const name = b.window === '5h' ? 'five_hour' : b.window === 'weekly' ? 'seven_day' : null;
          if (!name || typeof b.remaining_fraction !== 'number') continue;
          windows[name] = { pct: Math.round((1 - b.remaining_fraction) * 100), resetsAt: b.reset_time ? Date.parse(b.reset_time) : null };
        }
      }
      if (Object.keys(windows).length) { limits.agy = { windows, updatedAt: Date.now() }; save(); }
    } catch {
      // signed out, offline, or an older agy without this command
    }
    resolve();
  }));
}

// ---------- OpenRouter ----------

export async function refreshOpenRouter() {
  const key = getKey('openrouter');
  if (!key) { limits.openrouter = null; return; }
  try {
    const res = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
    const d = (await res.json()).data;
    if (d) {
      limits.openrouter = {
        usage: d.usage ?? null, monthUsage: d.usage_monthly ?? null, limit: d.limit ?? null,
        remaining: d.limit_remaining ?? null, freeTier: !!d.is_free_tier, updatedAt: Date.now(),
      };
      save();
    }
  } catch {}
}

// ---------- summary for the window ----------

export async function getUsage({ refresh = false } = {}) {
  if (refresh) {
    const ids = ['sub', 'chatgpt', ...(settings.accounts || []).map(a => a.id)];
    for (const id of ids.filter(i => baseOf(i) === 'chatgpt')) refreshCodexLimits(id);
    await Promise.all([...ids.filter(i => baseOf(i) === 'sub').map(refreshClaudeLimits), refreshOpenRouter(), refreshAgyLimits()]);
  }
  dropOldBlocks();
  return {
    limits,
    month: usage.months[monthKey()] || {},
    today: usage.days[dayKey()] || {},
    budgets: settings.budgets,
    stopAtBudget: settings.stopAtBudget,
  };
}
