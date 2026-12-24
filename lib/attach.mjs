// Photos and videos the user attaches to a message. They're copied into the chat's project folder
// (attachments/), so every AI can open them with its own file tools. A video also comes with still
// frames, taken by the window, since most models can't watch a video.
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'attachments';
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const VIDEO = /\.(mp4|m4v|webm|mov|mkv|ogv|avi|3gp)$/i;
const MAX_FILES = 10;
const MAX_BYTES = 500 * 1024 * 1024;

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// a path in the folder that isn't taken yet
function freePath(dir, base, ext) {
  let p = path.join(dir, base + ext);
  for (let n = 2; fs.existsSync(p); n++) p = path.join(dir, `${base}-${n}${ext}`);
  return p;
}

// list: [{ name, path? | data?, views: [{ data, time? }], duration? }] from the window.
export async function save(cwd, list) {
  if (!list?.length) return [];
  if (list.length > MAX_FILES) throw new Error(`Attach up to ${MAX_FILES} files at a time.`);
  const dir = path.join(cwd, DIR);
  // check them all first, so a bad one doesn't leave half of them behind
  const checked = list.map(a => {
    const name = path.basename(String(a.name || 'file'));
    const ext = path.extname(name).toLowerCase();
    const kind = IMAGE.test(name) ? 'image' : VIDEO.test(name) ? 'video' : null;
    if (!kind) throw new Error(`${name} isn't a photo or video Dinos ASW can attach.`);
    const size = a.path ? fs.statSync(a.path).size : a.data?.byteLength || 0;
    if (!size) throw new Error(`${name} is empty.`);
    // a video on disk is only copied, so it can be any size; the rest is read into memory
    if (size > MAX_BYTES && !(kind === 'video' && a.path)) throw new Error(`${name} is over 500 MB.`);
    const base = name.slice(0, -ext.length).replace(/[^\p{L}\p{N} ._()-]+/gu, '_').trim().slice(0, 60) || 'file';
    return { ...a, name, ext, kind, base };
  });
  fs.mkdirSync(dir, { recursive: true });
  const saved = [];
  for (const a of checked) {
    const file = freePath(dir, a.base, a.ext);
    if (a.path) await fs.promises.copyFile(a.path, file);   // async: a big video mustn't freeze the window
    else fs.writeFileSync(file, Buffer.from(a.data));
    const stills = (a.views || []).slice(0, 8).map(v => {
      const at = Number.isFinite(v.time) ? `-at-${clock(v.time).replace(':', 'm')}s` : '-view';
      const p = freePath(dir, path.basename(file, a.ext) + at, '.jpg');
      fs.writeFileSync(p, Buffer.from(v.data));
      return p;
    });
    // the pictures a model can look at: a photo itself (or its smaller copy), a video's frames
    const views = stills.length ? stills : a.kind === 'image' ? [file] : [];
    saved.push({ name: path.basename(file), file, kind: a.kind, views, duration: Number.isFinite(a.duration) ? a.duration : undefined });
  }
  return saved;
}

// What the AI is told about them, after the user's words.
export function note(cwd, files) {
  if (!files?.length) return '';
  const rel = p => path.relative(cwd, p).replace(/\\/g, '/');
  const lines = files.map(f => {
    if (f.kind === 'image') return `- ${rel(f.file)} (photo)${f.views[0] !== f.file ? `, a copy that's easier to open: ${rel(f.views[0])}` : ''}`;
    return `- ${rel(f.file)} (video${f.duration ? `, ${clock(f.duration)}` : ''})${f.views.length ? `. Still frames from it: ${f.views.map(rel).join(', ')}` : '. No frames could be taken from it.'}`;
  });
  const video = files.some(f => f.kind === 'video') ? ' From a video you only get still frames, not its motion or sound: say so if that matters.' : '';
  return `\n\n(The user attached ${files.length === 1 ? 'this file' : 'these files'}, saved in the project folder:\n${lines.join('\n')}\nLook at the pictures with your file or image viewing tool before answering.${video})`;
}

export const pictures = files => (files || []).flatMap(f => f.views).filter(p => fs.existsSync(p)).slice(0, 12);

export const names = files => (files?.length ? `[attached: ${files.map(f => f.name).join(', ')}]` : '');
