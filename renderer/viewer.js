// Looking at a picture up close: click to zoom in, the wheel to zoom more, drag to move around.
// Videos play here too.
// Esc, Close or a click beside the picture goes back.

const iv = { path: '', fit: 1, scale: 1, x: 0, y: 0, drag: null, video: false };
const IV_VIDEO = /\.(mp4|m4v|webm|mov|mkv|ogv|avi|3gp)$/i;

// scaled around the point (cx, cy) of the stage; a picture smaller than the stage stays centred
function ivZoom(scale, cx, cy) {
  const stage = $('ivStage');
  const img = $('ivImg');
  const next = Math.max(iv.fit, Math.min(scale, Math.max(8, iv.fit * 4)));
  iv.x = cx - (cx - iv.x) * next / iv.scale;
  iv.y = cy - (cy - iv.y) * next / iv.scale;
  iv.scale = next;
  ivPlace(stage, img);
}

function ivPlace(stage = $('ivStage'), img = $('ivImg')) {
  const keep = (pos, size, room) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, pos)));
  iv.x = keep(iv.x, img.naturalWidth * iv.scale, stage.clientWidth);
  iv.y = keep(iv.y, img.naturalHeight * iv.scale, stage.clientHeight);
  img.style.transform = `translate(${iv.x}px, ${iv.y}px) scale(${iv.scale})`;
  img.style.cursor = iv.scale > iv.fit * 1.01 ? 'grab' : 'zoom-in';
}

function ivFit() {
  const stage = $('ivStage');
  const img = $('ivImg');
  if (!img.naturalWidth) return;
  iv.fit = Math.min(1, stage.clientWidth / img.naturalWidth, stage.clientHeight / img.naturalHeight);
  iv.scale = iv.fit;
  iv.x = iv.y = 0;
  ivPlace();
}

// src is what's shown; path (if it's a file) can also be opened in another app
function viewImage(src, path = '', name = '') {
  const img = $('ivImg');
  const video = $('ivVideo');
  iv.path = path;
  iv.video = IV_VIDEO.test(path);
  img.hidden = iv.video;
  video.hidden = !iv.video;
  $('ivError').hidden = true;
  $('ivName').textContent = name && name !== 'Screenshot' ? name : path.split(/[\\/]/).pop();
  $('ivOpen').hidden = !path;
  if (iv.video) {
    video.src = src;
    video.play().catch(() => {});
  } else {
    img.style.visibility = 'hidden';
    img.onload = () => { img.style.visibility = ''; ivFit(); };
    img.src = src;
  }
  if (!$('imageView').open) $('imageView').showModal();
}

const ivPoint = e => {
  const box = $('ivStage').getBoundingClientRect();
  return [e.clientX - box.left, e.clientY - box.top];
};

$('ivStage').addEventListener('wheel', e => {
  e.preventDefault();
  if (!iv.video) ivZoom(iv.scale * Math.exp(-e.deltaY / 500), ...ivPoint(e));
}, { passive: false });

$('ivStage').addEventListener('pointerdown', e => {
  if (e.button !== 0 || e.target.id === 'ivVideo') return;   // the player's own controls
  iv.drag = { x: e.clientX, y: e.clientY, onImage: e.target.id === 'ivImg', moved: false };
  $('ivStage').setPointerCapture(e.pointerId);
});
$('ivStage').addEventListener('pointermove', e => {
  const d = iv.drag;
  if (!d) return;
  if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
  iv.x += e.clientX - d.x;
  iv.y += e.clientY - d.y;
  Object.assign(d, { x: e.clientX, y: e.clientY, moved: true });
  ivPlace();
});
$('ivStage').addEventListener('pointerup', e => {
  const d = iv.drag;
  iv.drag = null;
  if (!d || d.moved) return;
  if (!d.onImage) return $('imageView').close();
  if (iv.video) return;
  // a click: zoom in on that spot (to full size at least), or back out
  if (iv.scale > iv.fit * 1.01) ivFit();
  else ivZoom(Math.max(1, iv.fit * 2.5), ...ivPoint(e));
});
$('ivStage').addEventListener('pointercancel', () => { iv.drag = null; });

$('ivClose').addEventListener('click', () => $('imageView').close());
$('ivOpen').addEventListener('click', () => api.openPath(iv.path));
$('ivVideo').addEventListener('error', () => {
  if (!iv.video || !$('imageView').open) return;
  $('ivVideo').hidden = true;
  $('ivError').hidden = false;
});
$('imageView').addEventListener('close', () => {
  $('ivImg').removeAttribute('src');
  $('ivVideo').pause();
  $('ivVideo').removeAttribute('src');
  $('ivVideo').load();   // let go of the file
  iv.video = false;
});
window.addEventListener('resize', () => { if ($('imageView').open && !iv.video) ivFit(); });
