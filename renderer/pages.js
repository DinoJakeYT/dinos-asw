// The Music, Plugins and Agents tabs in the sidebar: full pages shown in place of the chat.

let page = null;
let panelWasOpen = false;   // the Studio panel beside the chat, to bring back afterwards

function showPage(name) {
  if (name === page) return;
  closePopover();
  if (!page) panelWasOpen = studio.open;
  const leftRaptor = page === 'desktop';
  page = name;
  showStudio(false);
  studio.library = name === 'music';
  Object.assign(studio, { data: null, file: null, key: '', startBeat: 0, fresh: null, composing: false, check: null, needsChat: name === 'music' });
  clearSelection();
  $('studioStatus').textContent = '';
  document.body.classList.toggle('paged', !!name && name !== 'desktop');
  document.body.classList.toggle('page-desktop', name === 'desktop');
  document.body.classList.toggle('page-music', name === 'music');
  $('pluginsPage').hidden = name !== 'plugins';
  $('subagentsPage').hidden = name !== 'agents';
  if (name === 'agents') loadSubagents();
  $('looksPage').hidden = name !== 'looks';
  if (name === 'looks') loadStudioPage();
  $('studioClose').hidden = name === 'music';
  document.querySelectorAll('#pageNav .nav-item').forEach(b => b.classList.toggle('on', b.dataset.page === name));
  renderStudio();
  const welcome = document.querySelector('#welcome h1');
  welcome.textContent = name === 'music' ? 'What song should we make?' : name === 'desktop' ? 'What should Raptor do?' : 'What should we hatch today?';
  document.querySelector('#welcome p').textContent = name === 'music'
    ? 'Say the style, mood or instruments. Watch it appear, then pick any part you want redone.'
    : name === 'desktop' ? 'Turn Raptor on, then say or type a task. It sees your screen, works the mouse and keyboard, and asks before it acts.'
      : "Pick any AI, then chat or have it build something in this chat's own folder.";
  // Raptor's chats are only shown in its own area
  if (leftRaptor && state.chat?.desktop) newChat({ inMusic: true });
  else renderList();
  refreshSendButton();
  if (name === 'music') showStudio(true);
  else if (!name && panelWasOpen) showStudio(true);
  if (name === 'plugins') {
    api.plugins().then(renderPlugins);
    renderPluginDrafts();
  }
}

document.querySelectorAll('#pageNav .nav-item').forEach(b => b.addEventListener('click', () => {
  if (b.dataset.page === 'desktop') return void openRaptor();
  showPage(b.dataset.page);
}));

// into Raptor's area (its latest chat, or a new one); clicking it again goes back to the ordinary chats
function openRaptor() {
  if (page === 'desktop') { showPage(null); return; }
  showPage('desktop');
  const last = state.chats.find(c => c.desktop && !c.hidden);
  if (last) openChat(last.id);
  else newChat();
}
document.querySelectorAll('.page-tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.page-tab').forEach(x => x.classList.toggle('on', x === t));
  document.querySelectorAll('.page-view').forEach(v => { v.hidden = v.dataset.view !== t.dataset.view; });
}));
