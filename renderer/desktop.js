// The Desktop button (AI control of the screen) and the microphone button.

let desk = { desktop: null, mic: 'off', heard: '' };

const voiceTarget = () => ({ desktop: page === 'desktop', chatId: state.chatId, model: currentModel(), team: currentTeam()?.id || null, permission: currentPermission() });

function renderDesk() {
  const on = !!desk.desktop && desk.desktop.state !== 'stopped';
  const b = $('desktopBtn');
  b.classList.toggle('desk-on', on);
  $('desktopLabel').textContent = !on ? 'Turn on Raptor' : desk.desktop.state === 'paused' ? 'Raptor paused' : 'Raptor ON';
  document.querySelector('#pageNav [data-page="desktop"]').classList.toggle('live', on);
  b.title = on ? 'The AI can see your screen and use the mouse and keyboard. Click for pause and stop.' : 'Let Raptor see your screen and use the mouse and keyboard';
  const m = $('micBtn');
  m.classList.toggle('listening', desk.mic === 'listening');
  m.classList.toggle('muted', desk.mic === 'muted');
  m.title = desk.mic === 'off' ? 'Talk to the AI (starts the microphone)' : desk.mic === 'muted' ? 'Microphone muted. Click for options' : 'Listening. Click to mute or stop';
  const line = $('micLine');
  line.hidden = desk.mic === 'off' && !desk.heard;
  line.textContent = desk.mic === 'listening' ? `● Listening${desk.heard ? `: “${desk.heard}”` : '… say what you want, or “stop”'}`
    : desk.mic === 'muted' ? 'Microphone muted' : desk.heard;
  line.classList.toggle('live', desk.mic === 'listening');
}

async function startDesktopControl() {
  const info = await api.desktopInfo(currentModel());
  if (!info.ok) return void confirmBox({ title: 'This model can\'t control the desktop', text: info.reason });
  const answer = await confirmBox({
    title: 'Let Raptor use your desktop?',
    text: `Screenshots of your whole display, with anything visible on it, are sent to ${info.where}${info.remote ? '' : ' (they stay on this PC)'}. Close anything private first.\n\n`
      + 'The AI can then move the mouse, click, scroll and type. It has its own pointer and sends its clicks and typing straight to the program, so you can keep using your mouse and keyboard. If a program ignores that, it borrows them for a moment while you are still. Ctrl+Alt+Q or the stop button stops it. It asks you before every action unless you tick the box below.\n\n'
      + `${info.note}`,
    yes: 'Turn it on',
    checkbox: 'Only ask me before risky actions (the check for "risky" can miss things)',
  });
  if (!answer.ok) return;
  const r = await api.desktopStart({ chatId: state.chatId, model: currentModel(), review: answer.checked ? 'risky' : 'all', consent: true });
  if (r.error) confirmBox({ title: 'Couldn\'t turn it on', text: r.error });
}

$('desktopBtn').addEventListener('click', () => {
  const d = desk.desktop;
  if (!d || d.state === 'stopped') return void startDesktopControl();
  openPopover($('desktopBtn'), menu([
    d.state === 'paused' ? { label: 'Resume', onClick: () => api.desktopControl('resume') } : { label: 'Pause', onClick: () => api.desktopControl('pause') },
    { label: 'Turn Raptor off', onClick: () => api.desktopControl('stop') },
    ...(d.approval ? [{ label: 'Allow the waiting action', onClick: () => api.desktopControl('allow', d.approval.id) }] : []),
  ]));
});

$('micBtn').addEventListener('click', async () => {
  if (desk.mic === 'off') {
    const answer = await confirmBox({
      title: 'Turn on the microphone?',
      text: 'Windows turns your speech into words on this PC; the sound is not sent anywhere. The words are sent to the AI as your messages, and a new one interrupts what it is doing.\n\nSay "stop", "pause", "mute" or "stop listening" at any time. Other sound from your speakers can be picked up, so a headset works best.',
      yes: 'Start listening',
    });
    if (!answer.ok) return;
    const r = await api.voice('start', voiceTarget());
    if (r?.error) confirmBox({ title: 'No voice input', text: r.error });
    return;
  }
  openPopover($('micBtn'), menu([
    desk.mic === 'muted' ? { label: 'Unmute', onClick: () => api.voice('unmute') } : { label: 'Mute', onClick: () => api.voice('mute') },
    { label: 'Stop listening', onClick: () => api.voice('stop') },
  ]));
});

// spoken words go to the chat that is open
document.addEventListener('click', () => { if (desk.mic !== 'off') setTimeout(() => api.voiceTarget(voiceTarget()), 0); }, true);
api.onDesktopState(s => { desk = s; renderDesk(); });
api.onDesktopChat(({ chatId }) => openChat(chatId));
api.desktopStatus().then(s => { desk = s; renderDesk(); });
