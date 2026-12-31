// The agent map: the lead, its sub-agents and team helpers, and background tasks.
let agentPick = null;   // the node whose activity is shown

const agentNodes = () => state.chat?.agents || [];
const agentBusy = n => n.status === 'running' || n.status === 'waiting';

function agentTime(n) {
  const s = Math.max(0, Math.round(((n.endedAt || Date.now()) - n.startedAt) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
const agentTokens = t => (t >= 1000 ? `${(t / 1000).toFixed(1)}k tokens` : t ? `${t} tokens` : '');

function agentCard(title, sub, status, onClick) {
  const card = el('<div class="am-card"><div class="t"><span class="am-dot"></span><span></span></div><div class="d"></div></div>');
  card.querySelector('.am-dot').classList.add(status || 'done');
  card.querySelector('.t span:last-child').textContent = title;
  card.title = title;
  card.querySelector('.d').textContent = sub;
  if (onClick) card.addEventListener('click', onClick);
  return card;
}

// a helper's activity is its own messages in the chat; a sub-agent's is kept on the node
function agentSteps(n) {
  if (n.kind !== 'helper') return n.steps;
  return (n.items || []).map(i => state.chat.items[i]).filter(it => it && (it.type === 'tool' || it.type === 'assistant')).map(it => (it.type === 'tool'
    ? { name: it.name.replace(/^mcp__\w+__/, ''), text: it.input?.description || it.input?.command || it.input?.file_path || it.input?.pattern || it.input?.query || '' }
    : { name: 'Says', text: (it.text || '').slice(0, 200) }));
}

function renderAgents() {
  const nodes = agentNodes();
  const busy = nodes.filter(agentBusy).length;
  $('agentsBtn').hidden = !nodes.length;
  $('agentsLabel').textContent = busy ? `Agents (${busy})` : 'Agents';
  if (!$('agentMap').open) return;

  const pick = id => () => { agentPick = id; renderAgents(); };
  $('agentRoot').replaceWith(Object.assign(agentCard(state.chat?.title || 'New chat',
    [state.chat ? shortModel(state.chat.model) : '', agentTokens(state.chat?.leadTokens)].filter(Boolean).join(' · '),
    state.running ? 'running' : 'done', null), { id: 'agentRoot' }));

  const tasks = nodes.filter(n => n.kind === 'task');
  const list = nodes.filter(n => n.kind !== 'task');
  const draw = (box, rows) => {
    const top = box.scrollTop;
    box.innerHTML = '';
    for (const n of rows) {
      const card = agentCard(n.title, [n.detail, n.status === 'waiting' ? 'waiting its turn' : agentTime(n), agentTokens(n.tokens)].filter(Boolean).join(' · '), n.status, pick(n.id));
      if (n.parent && nodes.some(p => p.id === n.parent)) card.classList.add('child');
      card.classList.toggle('sel', n.id === agentPick);
      box.appendChild(card);
    }
    box.scrollTop = top;
  };
  draw($('agentList'), list);
  draw($('agentTasks'), tasks);
  if (!list.length) $('agentList').innerHTML = '<p class="hint">No sub-agents or helpers in this chat yet.</p>';
  $('agentTasksHead').textContent = tasks.length ? `${tasks.length} background task${tasks.length === 1 ? '' : 's'}` : '';

  const node = nodes.find(n => n.id === agentPick);
  $('agentDetail').hidden = !node;
  if (!node) return;
  $('agentDetailTitle').textContent = node.title;
  const box = $('agentSteps');
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
  box.innerHTML = '';
  for (const s of agentSteps(node)) {
    const row = el('<div class="am-step"><b></b><span></span></div>');
    row.querySelector('b').textContent = s.name;
    row.querySelector('span').textContent = s.text;
    row.title = s.text;
    box.appendChild(row);
  }
  if (!box.children.length) box.innerHTML = `<p class="hint">${node.kind === 'task' ? 'Runs in the background. Its output goes to the AI.' : 'Nothing to show yet.'}</p>`;
  if (atEnd) box.scrollTop = box.scrollHeight;
  $('agentStop').hidden = !agentBusy(node);
  $('agentStop').disabled = !!node.stopping;
  $('agentStop').textContent = node.stopping ? 'Stopping…' : node.kind === 'task' ? 'Stop task' : 'Stop agent';
  $('agentOpen').hidden = !(node.kind === 'helper' ? node.items?.length : node.itemIndex >= 0);
  $('agentPromote').hidden = node.kind !== 'agent' || agentBusy(node);
}

$('agentsBtn').addEventListener('click', () => {
  closePopover();
  agentPick = (agentNodes().find(agentBusy) || agentNodes().at(-1))?.id || null;
  $('agentMap').showModal();
  renderAgents();
});
$('agentClose').addEventListener('click', () => $('agentMap').close());
$('agentStop').addEventListener('click', () => api.stopAgent(state.chatId, agentPick));
$('agentOpen').addEventListener('click', () => {
  const node = agentNodes().find(n => n.id === agentPick);
  if (!node) return;
  $('agentMap').close();
  const target = itemEls[node.kind === 'helper' ? node.items[0] : node.itemIndex];
  target?.scrollIntoView({ block: 'start' });
  target?.querySelector('.card')?.classList.add('open');
});
// keeps the running times moving
setInterval(() => { if ($('agentMap').open && agentNodes().some(agentBusy)) renderAgents(); }, 1000);
