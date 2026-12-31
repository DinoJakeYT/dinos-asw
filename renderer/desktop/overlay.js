// Draws Raptor's notes over the screen. The words are set as text, never as markup.
const art = document.getElementById('art');

function add(name, attrs, text, before) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text) n.textContent = text;
  art.insertBefore(n, before || null);
  return n;
}

// shapes are in the display's physical pixels; the page shrinks them by its scaling
window.render = ({ shapes, width, height }) => {
  art.replaceChildren();
  art.setAttribute('viewBox', `0 0 ${width} ${height}`);
  for (const s of shapes) {
    const line = { fill: 'none', stroke: s.color || '#f59e0b', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    if (s.kind === 'box') add('rect', { x: Math.min(s.x, s.x2), y: Math.min(s.y, s.y2), width: Math.abs(s.x2 - s.x), height: Math.abs(s.y2 - s.y), rx: 8, ...line });
    if (s.kind === 'circle') add('ellipse', { cx: (s.x + s.x2) / 2, cy: (s.y + s.y2) / 2, rx: Math.abs(s.x2 - s.x) / 2, ry: Math.abs(s.y2 - s.y) / 2, ...line });
    if (s.kind === 'arrow') {
      const angle = Math.atan2(s.y2 - s.y, s.x2 - s.x);
      const head = turn => `${s.x2 - 24 * Math.cos(angle + turn)},${s.y2 - 24 * Math.sin(angle + turn)}`;
      add('path', { d: `M${s.x},${s.y}L${s.x2},${s.y2}M${head(0.45)}L${s.x2},${s.y2}L${head(-0.45)}`, ...line });
    }
    if (!s.text) continue;
    const size = s.size || 26;
    // a label starts at its point; words on a shape sit just above it
    const x = s.kind === 'label' ? s.x : Math.min(s.x, s.x2 ?? s.x);
    const y = s.kind === 'label' ? s.y + size : Math.max(size + 6, Math.min(s.y, s.y2 ?? s.y) - 12);
    const bare = s.background === 'none';
    const words = add('text', { x, y, fill: s.color || '#ffffff', 'font-size': size, 'font-family': 'Segoe UI, sans-serif', 'font-weight': 700,
      ...(bare ? { stroke: '#111111', 'stroke-width': Math.max(3, size / 5), 'paint-order': 'stroke' } : {}) });
    s.text.split('\n').forEach((part, i) => {
      const row = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
      row.setAttribute('x', x);
      row.setAttribute('dy', i ? size * 1.35 : 0);
      row.textContent = part;
      words.appendChild(row);
    });
    if (!bare) {
      const b = words.getBBox(), pad = size * 0.55;
      add('rect', { x: b.x - pad, y: b.y - pad / 2, width: b.width + pad * 2, height: b.height + pad, rx: size * 0.6, fill: s.background || '#172033' }, '', words);
    }
  }
};
