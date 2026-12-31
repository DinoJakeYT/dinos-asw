// The Agents tab: sub-agents that did work, saved, carried on in a chat of their own, or merged.
let subAll = [];
let subShown = 60;
const subPicks = new Set();

async function loadSubagents() {
  $('subStatus').textContent = 'Looking…';
  subAll = await api.subagents();
  for (const id of [...subPicks]) if (!subAll.some(a => a.id === id)) subPicks.delete(id);
  $('subStatus').textContent = '';
  renderSubagents();
}

function renderSubagents() {
  const words = $('subSearch').value.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = subAll.filter(a => (!$('subSavedOnly').checked || a.saved)
    && words.every(w => `${a.title} ${a.type} ${a.project} ${a.model}`.toLowerCase().includes(w)));
  const box = $('subList');
  box.innerHTML = '';
  for (const a of rows.slice(0, subShown)) {
    const row = el('<div class="sub-row"><input type="checkbox"><div class="sub-text"><div class="t"></div><div class="d"></div></div><button class="btn sub-save"></button><button class="btn sub-go">Make main agent</button></div>');
    const tick = row.querySelector('input');
    tick.checked = subPicks.has(a.id);
    tick.addEventListener('change', () => {
      if (tick.checked) subPicks.add(a.id); else subPicks.delete(a.id);
      renderPicked();
    });
    row.querySelector('.t').textContent = a.title;
    row.querySelector('.t').title = a.title;
    row.querySelector('.d').textContent = [a.type, a.model.replace(/^claude-/, ''), a.project, new Date(a.date).toLocaleDateString()].filter(Boolean).join(' · ');
    const keep = row.querySelector('.sub-save');
    keep.textContent = a.saved ? 'Saved ✓' : 'Save';
    keep.title = a.saved ? 'Remove the saved copy' : 'Keep a copy';
    keep.addEventListener('click', async () => {
      if (a.saved && !confirm(`Remove the saved copy of "${a.title}"? If Claude has already cleared its own, it is gone for good.`)) return;
      subAll = await (a.saved ? api.unsaveSubagent(a.id) : api.saveSubagents([a.id]));
      renderSubagents();
    });
    if (a.memory) {
      const read = el('<button class="btn" title="What this agent remembers for good">Memory</button>');
      read.addEventListener('click', () => api.openPath(a.memory));
      row.querySelector('.sub-go').before(read);
    }
    row.querySelector('.sub-go').addEventListener('click', () => promoteSubagents([a.id]));
    box.appendChild(row);
  }
  if (!rows.length) box.innerHTML = `<p class="hint">${subAll.length ? 'Nothing matches.' : 'No sub-agents found yet. They appear once an AI starts one.'}</p>`;
  else if (rows.length > subShown) {
    const more = el('<button class="btn">Show more</button>');
    more.addEventListener('click', () => { subShown += 60; renderSubagents(); });
    box.appendChild(more);
  }
  renderPicked();
}

function renderPicked() {
  $('subPicked').hidden = !subPicks.size;
  $('subPickedText').textContent = `${subPicks.size} picked`;
  $('subMerge').hidden = subPicks.size < 2;
  $('subEach').textContent = subPicks.size < 2 ? 'Make main agent' : 'A chat for each';
}

// one chat for these ids; opens it unless more are still being made
async function promoteSubagents(ids, open = true) {
  const r = await api.promoteSubagents(ids);
  if (r.error) {
    $('subStatus').textContent = r.error;
    if (page !== 'agents') alert(r.error);
    return false;
  }
  if (r.team) (state.settings.teams ||= []).push(r.team);
  if (open) await openChat(r.chatId);
  return true;
}

$('subSearch').addEventListener('input', () => { subShown = 60; renderSubagents(); });
$('subSavedOnly').addEventListener('change', renderSubagents);
$('subClear').addEventListener('click', () => { subPicks.clear(); renderSubagents(); });
$('subSaveAll').addEventListener('click', async () => { subAll = await api.saveSubagents([...subPicks]); renderSubagents(); });
$('subMerge').addEventListener('click', async () => {
  if (await promoteSubagents([...subPicks])) subPicks.clear();
});
$('subEach').addEventListener('click', async () => {
  const ids = [...subPicks];
  for (const [i, id] of ids.entries()) if (!await promoteSubagents([id], i === ids.length - 1)) return;
  subPicks.clear();
});

$('agentPromote').addEventListener('click', async () => {
  const node = agentNodes().find(n => n.id === agentPick);
  if (!node) return;
  const id = await api.findSubagent(node.toolUseId);
  if (!id) return alert("That sub-agent's conversation isn't on this PC any more.");
  $('agentMap').close();
  await promoteSubagents([id]);
});
