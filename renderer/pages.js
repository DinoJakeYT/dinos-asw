// The Music and Plugins tabs in the sidebar: full pages shown in place of the chat.

let page = null;
let panelWasOpen = false;   // the Studio panel beside the chat, to bring back afterwards

function showPage(name) {
  if (name === page) return;
  closePopover();
  if (!page) panelWasOpen = studio.open;
  page = name;
  showStudio(false);
  studio.library = name === 'music';
  Object.assign(studio, { data: null, file: null, key: '', startBeat: 0, fresh: null, composing: false, check: null, needsChat: name === 'music' });
  clearSelection();
  $('studioStatus').textContent = '';
  document.body.classList.toggle('paged', !!name);
  document.body.classList.toggle('page-music', name === 'music');
  $('pluginsPage').hidden = name !== 'plugins';
  $('studioClose').hidden = name === 'music';
  document.querySelectorAll('#pageNav .nav-item').forEach(b => b.classList.toggle('on', b.dataset.page === name));
  renderStudio();
  const welcome = document.querySelector('#welcome h1');
  welcome.textContent = name === 'music' ? 'What song should we make?' : 'What should we hatch today?';
  document.querySelector('#welcome p').textContent = name === 'music'
    ? 'Say the style, mood or instruments. Watch it appear, then pick any part you want redone.'
    : "Pick any AI, then chat or have it build something in this chat's own folder.";
  refreshSendButton();
  if (name === 'music') showStudio(true);
  else if (!name && panelWasOpen) showStudio(true);
  if (name === 'plugins') {
    api.plugins().then(renderPlugins);
    renderPluginDrafts();
  }
}

document.querySelectorAll('#pageNav .nav-item').forEach(b => b.addEventListener('click', () => showPage(b.dataset.page)));
document.querySelectorAll('.page-tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.page-tab').forEach(x => x.classList.toggle('on', x === t));
  document.querySelectorAll('.page-view').forEach(v => { v.hidden = v.dataset.view !== t.dataset.view; });
}));
