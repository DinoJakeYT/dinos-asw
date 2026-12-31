// "Carry on when you hit a limit": which other AI takes over when one runs out partway through.
// Only sign-ins the user already pays for: never an API key, so it can't start costing money by itself.

// Stricter than the meters' own check: "context length exceeded" or a timeout must not move a chat.
export const LIMIT_HIT = /usage limit|(hit|reached) (your|the) [\w -]*limit|limit (has been )?reached|rate.?limit|quota|too many requests|\b429\b|out of credits|insufficient.?(credits|funds|balance)/i;

const BASES = ['sub', 'chatgpt', 'agy'];

// from: the "provider:model" that ran out. tried: providers already used for this message.
// signedIn: provider -> true. accounts: extra sign-ins [{ id, base }]. blocked: provider -> anything when at its limit.
export function nextModel({ from, tried = [], signedIn = {}, accounts = [], blocked = {} }) {
  const [provider, ...rest] = String(from).split(':');
  if (provider === 'local') return null;
  const baseOf = id => accounts.find(a => a.id === id)?.base || (id === 'api' ? 'sub' : id === 'openai' ? 'chatgpt' : id === 'gemini' ? 'agy' : id);
  const all = BASES.flatMap(base => [base, ...accounts.filter(a => a.base === base).map(a => a.id)]);
  const same = baseOf(provider);
  // another account of the same AI first, so it behaves the way the user chose
  const order = [...all.filter(id => baseOf(id) === same), ...all.filter(id => baseOf(id) !== same)];
  const id = order.find(p => p !== provider && !tried.includes(p) && signedIn[p] && !blocked[p]);
  return id ? `${id}:${baseOf(id) === same ? rest.join(':') : ''}` : null;
}
