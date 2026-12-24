// Attaching photos and videos: the paperclip, drag and drop, and paste.

let attachments = [];     // waiting in the message box: { name, path|data, views, duration, thumb, kind }
let attaching = 0;        // files still being read

const ATTACH_IMAGE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const ATTACH_VIDEO = /\.(mp4|m4v|webm|mov|mkv|ogv|avi|3gp)$/i;

const waitFor = (target, event, ms = 15000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => done(reject, new Error('timed out')), ms);
  const ok = () => done(resolve);
  const bad = () => done(reject, new Error('unreadable'));
  function done(fn, value) {
    clearTimeout(timer);
    target.removeEventListener(event, ok);
    target.removeEventListener('error', bad);
    fn(value);
  }
  target.addEventListener(event, ok);
  target.addEventListener('error', bad);
});

// source drawn no bigger than max pixels on its long side
function drawScaled(source, width, height, max) {
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';   // see-through parts would turn black in a JPEG
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const jpeg = canvas => new Promise(resolve => canvas.toBlob(async b => resolve(new Uint8Array(await b.arrayBuffer())), 'image/jpeg', 0.86));

async function readImage(file) {
  const bitmap = await createImageBitmap(file);
  const thumb = drawScaled(bitmap, bitmap.width, bitmap.height, 160).toDataURL('image/jpeg', 0.8);
  // some models refuse big pictures or unusual formats: give them a smaller JPEG copy as well
  const fine = /\.(png|jpe?g|gif|webp)$/i.test(file.name) && file.size < 3.5e6 && Math.max(bitmap.width, bitmap.height) <= 2000;
  const views = fine ? [] : [{ data: await jpeg(drawScaled(bitmap, bitmap.width, bitmap.height, 2000)) }];
  bitmap.close();
  return { thumb, views };
}

async function readVideo(file) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  try {
    video.muted = true;
    video.preload = 'auto';
    video.src = url;
    await waitFor(video, 'loadeddata');
    if (!Number.isFinite(video.duration)) {   // screen recordings often don't say how long they are
      video.currentTime = 1e7;
      await waitFor(video, 'seeked');
    }
    const duration = Number.isFinite(video.duration) ? video.duration : video.currentTime;
    if (!video.videoWidth) return { thumb: '', views: [], duration };
    const count = duration < 3 ? 3 : duration < 30 ? 6 : 8;
    const views = [];
    let thumb = '';
    for (let i = 0; i < count; i++) {
      const time = duration * (i + 0.5) / count;
      video.currentTime = time;
      await waitFor(video, 'seeked');
      const frame = drawScaled(video, video.videoWidth, video.videoHeight, 1280);
      views.push({ data: await jpeg(frame), time });
      thumb ||= drawScaled(frame, frame.width, frame.height, 160).toDataURL('image/jpeg', 0.8);
    }
    return { thumb, views, duration };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function addFiles(files) {
  const list = [...files];
  const problems = [];
  for (const file of list) {
    const pasted = !api.filePath(file);
    // a pasted screenshot has no useful name
    const name = pasted && /^image\.\w+$/i.test(file.name) ? `pasted-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}.${file.name.split('.').pop()}` : file.name;
    const kind = ATTACH_IMAGE.test(name) ? 'image' : ATTACH_VIDEO.test(name) ? 'video' : null;
    if (!kind) { problems.push(`${name} isn't a photo or video.`); continue; }
    // videos from disk can be any size (see lib/attach.mjs)
    if (file.size > 500 * 1024 * 1024 && !(kind === 'video' && !pasted)) { problems.push(`${name} is over 500 MB.`); continue; }
    if (attachments.length + attaching >= 10) { problems.push('Up to 10 files fit in one message.'); break; }
    attaching++;
    renderAttachments();
    try {
      let read;
      try {
        read = kind === 'image' ? await readImage(file) : await readVideo(file);
      } catch {
        if (kind === 'image') { problems.push(`${name} couldn't be opened. Save it as PNG or JPEG and try again.`); continue; }
        read = { thumb: '', views: [] };   // still attached: the AI can work with the file itself
        problems.push(`${name} is attached, but no frames could be taken from it, so AIs can't see what's in it. MP4 (H.264) or WebM works.`);
      }
      const from = pasted ? { data: new Uint8Array(await file.arrayBuffer()) } : { path: api.filePath(file) };
      attachments.push({ name, kind, ...from, ...read });
    } finally {
      attaching--;
      renderAttachments();
    }
  }
  if (problems.length) confirmBox({ title: 'About those files', text: problems.join('\n'), yes: 'OK' });
  els.input.focus();
}

function renderAttachments() {
  const box = $('attachList');
  box.hidden = !attachments.length && !attaching;
  box.innerHTML = attachments.map((a, i) => `
    <div class="att" title="${esc(a.name)}">
      ${a.thumb ? `<img src="${esc(a.thumb)}" alt="${esc(a.name)}">` : '<span class="att-none">?</span>'}
      ${a.kind === 'video' ? '<span class="att-play">&#9654;</span>' : ''}
      <button data-remove="${i}" title="Remove ${esc(a.name)}">&#10005;</button>
    </div>`).join('') + (attaching ? '<div class="att"><span class="spinner"></span></div>' : '');
  refreshSendButton();
}

const hasDraft = () => !!(els.input.value.trim() || attachments.length);

function takeAttachments() {
  const list = attachments.map(({ thumb, kind, ...a }) => a);
  const kept = attachments;
  attachments = [];
  renderAttachments();
  return { list, restore: () => { attachments = [...kept, ...attachments]; renderAttachments(); } };
}

$('attachList').addEventListener('click', e => {
  const i = e.target.closest('[data-remove]')?.dataset.remove;
  if (i === undefined) {
    const a = attachments[[...$('attachList').children].indexOf(e.target.closest('.att'))];
    if (!a) return;
    if (a.kind === 'video') return void (a.path && viewImage(fileUrl(a.path), a.path, a.name));
    if (a.path) return void viewImage(fileUrl(a.path), a.path, a.name);
    const reader = new FileReader();   // a pasted picture has no file yet (and the page only shows data: addresses)
    reader.onload = () => viewImage(reader.result, '', a.name);
    return void reader.readAsDataURL(new Blob([a.data], { type: `image/${a.name.split('.').pop().toLowerCase()}` }));
  }
  attachments.splice(Number(i), 1);
  renderAttachments();
});
$('attachBtn').addEventListener('click', () => $('attachInput').click());
$('attachInput').addEventListener('change', async () => {
  const input = $('attachInput');
  await addFiles(input.files);
  input.value = '';
});

// dropping files anywhere in the window attaches them (dragging chats in the sidebar is left alone)
const dragsFiles = e => e.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', e => {
  if (!dragsFiles(e)) return;
  e.preventDefault();
  document.body.classList.add('dropping');
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
document.addEventListener('drop', e => {
  document.body.classList.remove('dropping');
  if (!dragsFiles(e)) return;
  e.preventDefault();
  if (!document.querySelector('dialog[open]')) addFiles(e.dataTransfer.files);
});
document.addEventListener('paste', e => {
  if (!e.clipboardData?.files.length || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  addFiles(e.clipboardData.files);
});
