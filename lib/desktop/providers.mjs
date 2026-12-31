// Which of ASW's AI connections can do desktop control. It needs two things: tools the app can offer
// the model, and a model that can see the pictures those tools return. What can be ruled out up front is
// refused here; everything else still has to read a code off a test picture before it may act.

const NAMES = { claude: 'Claude', codex: 'ChatGPT / Codex', agy: 'Gemini (Antigravity)', gemini: 'Gemini CLI', local: 'the local model engine' };

// engine: ASW's engine for the provider; caps: Ollama's capability list for a local model
export function support({ provider, engine, model, caps = null }) {
  const who = `${NAMES[engine] || engine}${model ? ` (${model})` : ''}`;
  if (engine === 'gemini') {
    return { ok: false, reason: 'The Gemini API-key connection runs the Gemini CLI, which ASW cannot give its own tools. Use the Gemini subscription, Claude or ChatGPT.' };
  }
  if (provider === 'local' && !(caps || []).includes('vision')) {
    return { ok: false, reason: `${model || 'This local model'} can't see pictures (Ollama doesn't list "vision" for it). Pick a local model with vision, or a cloud model.` };
  }
  if (!NAMES[engine]) return { ok: false, reason: 'This connection has no tool support in ASW.' };
  return {
    ok: true,
    note: provider === 'local'
      ? `${who} lists vision. It still has to pass the picture check, and small local models often click in the wrong place.`
      : `${who} is checked when you send your first message: it has to read a code from a test picture before it can touch anything.`,
  };
}

// Where the screenshots go, for the opt-in notice.
export function destination({ provider, engine, label }) {
  if (provider === 'local') return { where: 'your local Ollama server', remote: false };
  return { where: `${label || NAMES[engine] || provider}'s servers`, remote: true };
}
