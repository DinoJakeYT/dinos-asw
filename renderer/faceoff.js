// Model face-off: one request, several AIs, keep the version you like.
$('faceBtn').addEventListener('click', async () => {
  if (page === 'desktop') return confirmBox({ title: 'Not in Raptor\'s area', text: 'Start a face-off from a normal chat.', yes: 'OK' });
  $('faceText').value = els.input.value;
  $('faceModels').textContent = 'Looking for your AIs…';
  $('faceDlg').showModal();
  const models = await api.faceoffModels();
  // one of each AI is ticked to begin with
  const families = ['sub:', 'chatgpt:', 'agy:'];
  $('faceModels').innerHTML = models.length < 2 ? '<p class="hint">A face-off needs two AIs. Sign in to another one in Settings.</p>'
    : models.map(m => `<label class="check-line"><input type="checkbox" value="${esc(m.value)}"${families.includes(m.value) ? ' checked' : ''}> ${esc(m.label)}</label>`).join('');
});

$('faceStart').addEventListener('click', async () => {
  const text = $('faceText').value.trim();
  const models = [...$('faceModels').querySelectorAll('input:checked')].map(i => i.value);
  if (!text || models.length < 2 || models.length > 4) {
    return confirmBox({ title: 'Not quite', text: 'Type what they should do, and pick 2 to 4 AIs.', yes: 'OK' });
  }
  $('faceStart').disabled = true;
  const attached = takeAttachments();
  const from = state.chatId;
  const r = await api.faceoff({ chatId: from, text, models, attachments: attached.list, cwd: state.draft.cwd, permission: currentPermission() });
  $('faceStart').disabled = false;
  if (r.error) {
    attached.restore();
    return confirmBox({ title: 'Couldn\'t start the face-off', text: r.error, yes: 'OK' });
  }
  $('faceDlg').close();
  els.input.value = '';
  autosize();
  state.settings = await api.getSettings();   // there's a Face-offs group in the sidebar now
  await refreshList();
  if (state.chatId === from) openChat(r.chatId);
});

function faceoffCard(index, it) {
  const card = el('<div class="faceoff"></div>');
  it.entries.forEach((e, n) => {
    const chat = state.chats.find(c => c.id === e.chatId);
    const working = e.status === 'working' && (chat?.running ?? true);
    const kept = it.kept === n;
    const status = kept ? `Kept · ${e.files || ''}` : working ? 'Working…' : e.status === 'failed' ? 'Failed' : e.status === 'done' ? `Finished · ${e.files || ''}` : 'Stopped';
    const row = el(`
      <div class="face-row">
        <div class="face-what"><b>${esc(e.label)}</b><span>${esc(status)}</span><span>${esc(e.summary || '')}</span></div>
        <button class="btn" data-a="open">Open</button>
        <button class="btn" data-a="play"${working ? ' hidden' : ''}>Play</button>
        <button class="btn primary" data-a="keep"${working || it.kept !== null || e.status === 'failed' ? ' hidden' : ''}>Keep this one</button>
      </div>`);
    row.querySelector('[data-a=open]').addEventListener('click', () => openChat(e.chatId));
    row.querySelector('[data-a=play]').addEventListener('click', async () => {
      const [first] = await api.runnables(e.chatId);
      const r = first ? await api.play(e.chatId, first.name) : { error: 'This version has nothing to run yet.' };
      if (r.error) confirmBox({ title: 'Couldn\'t start it', text: r.error, yes: 'OK' });
    });
    row.querySelector('[data-a=keep]').addEventListener('click', async () => {
      const ok = await confirmBox({ title: `Keep ${e.label}'s version?`, text: 'Its changes go into your project. You can undo them from the request above.', yes: 'Keep it' });
      if (!ok.ok) return;
      const r = await api.faceoffKeep(state.chatId, index, n);
      if (r.error) confirmBox({ title: 'Couldn\'t keep it', text: r.error, yes: 'OK' });
    });
    card.appendChild(row);
  });
  return card;
}
