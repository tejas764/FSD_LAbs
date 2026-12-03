import { byId, fmtTime, actionButton, saveDownload } from './field.js';

const palettes = {
  coast: ['#69d8de', '#ffad79'], plum: ['#c5a5ff', '#7ee6b6'], amber: ['#ffc866', '#a4beff'],
};
const frame = callback => requestAnimationFrame(callback);

export class IncidentChart {
  constructor(canvas, inspect) {
    this.canvas = canvas;
    this.inspect = inspect;
    this.points = [];
    this.pixels = [];
    this.selected = -1;
    this.options = { palette: 'coast', highlight: true };
    this.observer = new ResizeObserver(() => this.redraw());
    this.observer.observe(canvas.parentElement);
    window.addEventListener('resize', () => this.redraw());
    canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') this.hit(e); });
    canvas.addEventListener('click', e => this.hit(e));
    canvas.addEventListener('keydown', e => {
      if (!this.points.length || !['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(e.key)) return;
      e.preventDefault();
      if (e.key === 'Enter') { if (this.selected >= 0) this.inspect(this.points[this.selected].id); return; }
      let index = this.selected + (e.key === 'ArrowLeft' ? -1 : 1);
      if (e.key === 'Home') index = 0;
      if (e.key === 'End') index = this.points.length - 1;
      this.select(Math.min(this.points.length - 1, Math.max(0, index)));
    });
  }
  update(points, options) {
    this.options = options;
    this.points = points; // The compound timestamp index supplies chronological order.
    this.selected = -1;
    this.pixels = [];
    this.details();
    this.redraw();
  }
  redraw() {
    if (!this.pending) this.pending = frame(() => { this.pending = 0; this.draw(); });
  }
  draw() {
    const c = this.canvas, ctx = c.getContext('2d');
    const w = Math.floor(c.getBoundingClientRect().width);
    if (!ctx || w < 16) return;
    const h = w < 470 ? 310 : 345, ratio = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) {
      c.width = Math.round(w * ratio); c.height = Math.round(h * ratio); c.style.height = h + 'px';
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = this.options.theme === 'contrast' ? '#050a0d' : '#101f2b'; ctx.fillRect(0, 0, w, h);
    const [line, alert] = palettes[this.options.palette];
    const left = w < 470 ? 46 : 62, right = w - 20, top = 99, bottom = h - 54;
    ctx.fillStyle = '#f1f7f7'; ctx.font = '600 17px system-ui';
    ctx.fillText('People affected over time', 16, 27);
    ctx.font = '12px system-ui';
    ctx.strokeStyle = line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(17, 51); ctx.lineTo(39, 51); ctx.stroke();
    ctx.fillStyle = '#d3e0e5'; ctx.fillText('Incident', 46, 55);
    if (this.options.highlight) {
      diamond(ctx, 128, 51, 5, alert);
      ctx.fillStyle = '#d3e0e5'; ctx.fillText('High impact', 140, 55);
    }
    ctx.fillStyle = '#afc1cc'; ctx.font = '11px system-ui';
    ctx.fillText('People affected', 16, top - 12);
    const max = this.points.reduce((n, p) => Math.max(n, p.value), 1);
    const magnitude = 10 ** Math.floor(Math.log10(max));
    const step = Math.max(1, Math.ceil(max / 4 / (magnitude / 10)) * magnitude / 10);
    const ceiling = step * 4;
    for (let tick = 0; tick <= 4; tick++) {
      const y = bottom - tick * (bottom - top) / 4;
      ctx.strokeStyle = '#324550'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
      ctx.fillStyle = '#bacbd3'; ctx.textAlign = 'right'; ctx.fillText(Number((tick * step).toPrecision(5)).toLocaleString(), left - 7, y + 4);
    }
    ctx.textAlign = 'center'; ctx.fillText('Incident timestamp · local time', (left + right) / 2, h - 10);
    if (!this.points.length) {
      ctx.fillStyle = '#d5e2e8'; ctx.font = '14px system-ui'; ctx.fillText('No incidents in this range', (left + right) / 2, (top + bottom) / 2);
      ctx.textAlign = 'left'; return;
    }
    const lo = Date.parse(this.points[0].timestamp), hi = Date.parse(this.points.at(-1).timestamp);
    const ticks = lo === hi ? 1 : (w < 470 ? 2 : 4);
    ctx.font = '11px system-ui';
    for (let i = 0; i < ticks; i++) {
      const fraction = ticks === 1 ? 0.5 : i / (ticks - 1);
      const time = new Date(lo + fraction * (hi - lo));
      const label = hi - lo < 86400000 ? time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : time.toLocaleDateString([], { month: 'short', day: 'numeric' });
      ctx.textAlign = ticks === 1 ? 'center' : i === 0 ? 'left' : i === ticks - 1 ? 'right' : 'center';
      ctx.fillText(label, left + fraction * (right - left), bottom + 19);
    }
    ctx.textAlign = 'left';
    this.pixels = this.points.map(p => ({
      x: lo === hi ? (left + right) / 2 : left + (Date.parse(p.timestamp) - lo) / (hi - lo) * (right - left),
      y: bottom - p.value / ceiling * (bottom - top),
    }));
    ctx.strokeStyle = line; ctx.lineWidth = 1.5; ctx.beginPath();
    this.pixels.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();
    for (let i = 0; i < this.points.length; i++) {
      const { x, y } = this.pixels[i];
      if (this.options.highlight && this.points[i].anomaly) diamond(ctx, x, y, 5, alert);
      else if (this.points.length <= 120) { ctx.fillStyle = line; ctx.beginPath(); ctx.arc(x, y, 3, 0, 2 * Math.PI); ctx.fill(); }
    }
    if (this.selected >= 0) {
      const p = this.pixels[this.selected]; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, Math.PI * 2); ctx.stroke();
    }
  }
  hit(event) {
    if (!this.pixels.length) return;
    const bounds = this.canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    const radius = event.pointerType === 'touch' ? 22 : 12;
    let first = 0, last = this.pixels.length;
    while (first < last) {
      const mid = Math.floor((first + last) / 2);
      if (this.pixels[mid].x < x - radius) first = mid + 1; else last = mid;
    }
    let selected = -1, distance = radius * radius;
    for (let i = first; i < this.pixels.length && this.pixels[i].x <= x + radius; i++) {
      const p = this.pixels[i], d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d <= distance) { selected = i; distance = d; }
    }
    if (selected >= 0) this.select(selected);
  }
  select(i) {
    if (i === this.selected) return;
    this.selected = i; this.details(); this.redraw();
  }
  details() {
    const box = byId('pointDetail'), p = this.points[this.selected];
    box.replaceChildren();
    if (!p) { box.textContent = 'Hover or tap a point, or use the arrow keys on the chart to inspect incidents.'; return; }
    const title = document.createElement('strong');
    title.textContent = p.category + ' · ' + p.value.toLocaleString() + ' people';
    const note = document.createElement('span');
    note.textContent = [fmtTime(p.timestamp), p.severity + ' severity', 'z = ' + p.z.toFixed(3), p.anomaly ? 'High impact' : 'Within threshold', p.id].join(' · ');
    box.append(title, note, actionButton('Inspect report', () => this.inspect(p.id)));
  }
  async export() {
    this.draw();
    const blob = await new Promise((resolve, reject) => this.canvas.toBlob(b => b ? resolve(b) : reject(new Error('PNG export failed.')), 'image/png'));
    saveDownload(blob, 'resqnet-173-field-intelligence.png');
  }
}
function diamond(ctx, x, y, r, color) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill();
}
