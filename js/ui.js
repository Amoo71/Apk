// Small DOM toolkit: sheet, segmented control, switch and the panel builder.

import { getPath, CHARSETS } from './state.js';

const SHAPES_LIST = [
  ['square', 'Quadrat'], ['circle', 'Kreis'], ['diamond', 'Raute'], ['triangle', 'Dreieck'],
  ['plus', 'Plus'], ['ring', 'Ring'], ['hex', 'Sechseck'], ['line', 'Linie'],
];

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

// ---------- toast ----------
let toastTimer = 0;
export function toast(msg, ms = 2200) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- segmented ----------
export function segmented(options, value, onChange, variant = 'glass') {
  const root = el('div', `seg ${variant === 'inset' ? 'inset' : 'glass'}`);
  root.setAttribute('role', 'tablist');
  const thumb = el('span', 'seg-thumb');
  root.append(thumb);
  const n = options.length;
  const pad = variant === 'inset' ? 2 : 3;
  thumb.style.width = `calc((100% - ${pad * 2}px) / ${n})`;
  const btns = options.map(([v, label]) => {
    const b = el('button', null, label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.addEventListener('click', () => {
      if (root.dataset.value === v) return;
      set(v);
      onChange(v);
    });
    root.append(b);
    return [v, b];
  });
  function set(v) {
    root.dataset.value = v;
    btns.forEach(([bv, b], i) => {
      const on = bv === v;
      b.setAttribute('aria-selected', String(on));
      if (on) thumb.style.transform = `translateX(${i * 100}%)`;
    });
  }
  set(value);
  return { el: root, set };
}

export function switchEl(on, onChange) {
  const b = el('button', 'switch');
  b.type = 'button';
  b.setAttribute('role', 'switch');
  const set = (v) => { b.classList.toggle('on', !!v); b.setAttribute('aria-checked', String(!!v)); };
  b.addEventListener('click', () => {
    const v = !b.classList.contains('on');
    set(v);
    onChange(v);
  });
  set(on);
  return { el: b, set };
}

// ---------- sheet ----------
export class Sheet {
  constructor() {
    this.root = document.getElementById('sheet');
    this.scrim = document.getElementById('scrim');
    this.titleEl = document.getElementById('sheetTitle');
    this.subEl = document.getElementById('sheetSub');
    this.extra = document.getElementById('sheetExtra');
    this.body = document.getElementById('sheetBody');
    this.isOpen = false;
    this.size = 'half';
    this.listeners = new Set();
    document.getElementById('sheetClose').addEventListener('click', () => this.close());
    this.scrim.addEventListener('click', () => this.close());
    this.initDrag();
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.isOpen) this.close(); });
  }

  on(fn) { this.listeners.add(fn); }
  emit() { this.listeners.forEach((f) => f(this)); }

  open({ id, title, sub = '', extra = null, body, size = 'half', onClose = null }) {
    if (this.isOpen && this.onClose) this.onClose();
    this.id = id;
    this.titleEl.textContent = title;
    this.subEl.textContent = sub;
    this.extra.replaceChildren(...(extra ? [extra] : []));
    this.body.replaceChildren(body);
    this.body.scrollTop = 0;
    this.onClose = onClose;
    this.size = size;
    const h = size === 'full'
      ? 'calc(100dvh - var(--safe-t) - 18px)'
      : 'min(50dvh, 470px)';
    this.root.style.setProperty('--h', h);
    this.root.style.transform = '';
    this.scrim.classList.toggle('clear', size !== 'full');
    this.isOpen = true;
    requestAnimationFrame(() => {
      this.root.classList.add('open');
      this.scrim.classList.add('on');
      this.emit();
    });
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.classList.remove('open');
    this.root.style.transform = '';
    this.scrim.classList.remove('on');
    const cb = this.onClose;
    this.onClose = null;
    this.id = null;
    if (cb) cb();
    this.emit();
  }

  /** Target height (not the animated one), so layout can settle immediately. */
  height() {
    const vh = window.innerHeight;
    if (this.size === 'full') return vh - 18;
    return Math.min(vh * 0.5, 470);
  }

  initDrag() {
    const grab = [document.getElementById('sheetGrab'), document.getElementById('sheetHead')];
    let y0 = 0, t0 = 0, dy = 0, active = false;
    const down = (e) => {
      if (e.target.closest('button, input, .seg, .switch')) return;
      active = true; y0 = e.clientY; t0 = performance.now(); dy = 0;
      this.root.classList.add('dragging');
      e.currentTarget.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (!active) return;
      dy = Math.max(-20, e.clientY - y0);
      const d = dy < 0 ? dy * 0.3 : dy;
      this.root.style.transform = `translateY(${d}px)`;
    };
    const up = () => {
      if (!active) return;
      active = false;
      this.root.classList.remove('dragging');
      const v = dy / Math.max(1, performance.now() - t0);
      if (dy > 110 || v > 0.6) this.close();
      else this.root.style.transform = '';
    };
    grab.forEach((g) => {
      g.addEventListener('pointerdown', down);
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
      g.addEventListener('pointercancel', up);
    });
  }
}

// ---------- shapes for the grid picker ----------
const SHAPE_SVG = {
  square: '<rect x="5" y="5" width="14" height="14" rx="2.5"/>',
  circle: '<circle cx="12" cy="12" r="7.5"/>',
  diamond: '<path d="M12 3.5 20.5 12 12 20.5 3.5 12z"/>',
  triangle: '<path d="M12 4.5 20 19H4z"/>',
  plus: '<path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z"/>',
  ring: '<path fill-rule="evenodd" d="M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm0 4.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6z"/>',
  hex: '<path d="M12 3.5 19.4 7.75v8.5L12 20.5l-7.4-4.25v-8.5z"/>',
  line: '<path d="M17.2 4.4 19.6 6.8 6.8 19.6 4.4 17.2z"/>',
};

// ---------- panel builder ----------
/**
 * @param {object} panel  schema from state.js
 * @param {object} ctx    {state, app, set(path,v), defaults, note(id)}
 */
export function buildPanel(panel, ctx) {
  const root = el('div');
  const updaters = [];
  let group = null;
  const ensureGroup = () => {
    if (!group) { group = el('div', 'group'); root.append(group); }
    return group;
  };
  const get = (p) => getPath(ctx.state(), p);

  for (const c of panel.controls) {
    let node = null;
    let update = null;
    switch (c.type) {
      case 'section': {
        group = null;
        node = el('div', 'section-label', c.label);
        root.append(node);
        break;
      }
      case 'seg': {
        group = null;
        node = el('div', 'seg-wrap');
        if (c.label) node.append(el('div', 'section-label', c.label));
        const seg = segmented(c.options, get(c.path), (v) => ctx.set(c.path, v), 'inset');
        node.append(seg.el);
        root.append(node);
        update = () => seg.set(get(c.path));
        break;
      }
      case 'slider': {
        node = el('div', 'row');
        const head = el('div', 'row-head');
        const label = el('span', 'row-label', c.label);
        const val = el('span', 'row-value');
        head.append(label, val);
        const input = el('input');
        input.type = 'range';
        input.min = c.min; input.max = c.max; input.step = c.step;
        input.setAttribute('aria-label', c.label);
        const paint = (v) => {
          input.style.setProperty('--p', `${((v - c.min) / (c.max - c.min)) * 100}%`);
          val.textContent = c.fmt ? c.fmt(v) : String(v);
        };
        input.addEventListener('input', () => {
          const v = parseFloat(input.value);
          paint(v);
          ctx.set(c.path, v, true);
        });
        // double-tap the label to reset
        let last = 0;
        head.addEventListener('click', () => {
          const now = performance.now();
          if (now - last < 350) {
            const d = getPath(ctx.defaults, c.path);
            if (d != null) { input.value = d; paint(d); ctx.set(c.path, d); }
          }
          last = now;
        });
        node.append(head, input);
        ensureGroup().append(node);
        update = () => {
          const v = get(c.path);
          if (document.activeElement !== input) input.value = v;
          paint(v);
        };
        break;
      }
      case 'toggle': {
        node = el('div', 'row inline');
        const sw = switchEl(get(c.path), (v) => ctx.set(c.path, v));
        node.append(el('span', 'row-label', c.label), sw.el);
        ensureGroup().append(node);
        update = () => sw.set(get(c.path));
        break;
      }
      case 'color': {
        node = el('div', 'row inline');
        const wrap = el('div', 'swatches');
        const list = c.swatches || [];
        const btns = list.map((hex) => {
          const b = el('button', 'sw-btn');
          b.type = 'button';
          b.style.background = hex;
          b.setAttribute('aria-label', hex);
          b.addEventListener('click', () => ctx.set(c.path, hex));
          wrap.append(b);
          return [hex, b];
        });
        const custom = el('label', 'sw-btn sw-custom');
        const input = el('input');
        input.type = 'color';
        input.addEventListener('input', () => ctx.set(c.path, input.value, true));
        custom.append(input);
        wrap.append(custom);
        node.append(el('span', 'row-label', c.label), wrap);
        ensureGroup().append(node);
        update = () => {
          const v = String(get(c.path)).toLowerCase();
          input.value = v;
          let hit = false;
          btns.forEach(([hex, b]) => { const on = hex.toLowerCase() === v; hit ||= on; b.classList.toggle('active', on); });
          custom.classList.toggle('active', !hit);
          if (!hit) custom.style.background = v; else custom.style.background = '';
        };
        break;
      }
      case 'text': {
        node = el('div', 'row');
        const input = el('input', 'field mono');
        input.type = 'text';
        input.autocapitalize = 'off';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('autocorrect', 'off');
        input.addEventListener('input', () => ctx.set(c.path, input.value, true, { customCharset: true }));
        node.append(el('div', 'row-label', c.label), input);
        ensureGroup().append(node);
        update = () => { if (document.activeElement !== input) input.value = get(c.path); };
        break;
      }
      case 'button': {
        group = null;
        node = el('button', 'btn');
        node.type = 'button';
        if (c.icon) node.append(icon(c.icon));
        node.append(el('span', null, c.label));
        node.addEventListener('click', () => ctx.action(c.action));
        root.append(node);
        break;
      }
      case 'note': {
        group = null;
        node = el('div', 'note');
        root.append(node);
        update = () => {
          const html = c.text || (ctx.note && ctx.note(c.id)) || '';
          node.innerHTML = html;
          node.hidden = !html;
        };
        break;
      }
      case 'shapes': {
        group = null;
        node = el('div', 'shapes');
        const btns = SHAPES_LIST.map(([id, label]) => {
          const b = el('button', 'shape-btn');
          b.type = 'button';
          b.setAttribute('aria-label', label);
          b.innerHTML = `<svg viewBox="0 0 24 24">${SHAPE_SVG[id]}</svg>`;
          b.addEventListener('click', () => ctx.set(c.path, id));
          node.append(b);
          return [id, b];
        });
        root.append(node);
        update = () => btns.forEach(([id, b]) => b.classList.toggle('active', id === get(c.path)));
        break;
      }
      case 'charsets': {
        group = null;
        node = el('div', 'charsets');
        const btns = CHARSETS.map((cs) => {
          const b = el('button', 'cs-btn');
          b.type = 'button';
          const prev = Array.from(cs.chars).filter((ch) => ch !== ' ');
          const sample = prev.length > 6 ? prev.filter((_, i) => i % Math.ceil(prev.length / 6) === 0).slice(0, 6) : prev;
          b.append(el('b', null, cs.label), el('code', null, sample.join('')));
          b.addEventListener('click', () => ctx.set(c.path, cs.id, false, { charset: cs }));
          node.append(b);
          return [cs.id, b];
        });
        root.append(node);
        update = () => btns.forEach(([id, b]) => b.classList.toggle('active', id === get(c.path)));
        break;
      }
      default:
        break;
    }
    if (c.show && node) {
      const prev = update;
      update = () => {
        node.hidden = !c.show(ctx.state(), ctx.app);
        if (prev) prev();
      };
    }
    if (update) updaters.push(update);
  }
  const updateAll = () => updaters.forEach((f) => f());
  updateAll();
  return { el: root, update: updateAll };
}
