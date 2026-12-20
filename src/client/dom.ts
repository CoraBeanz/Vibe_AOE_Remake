// Tiny DOM helpers shared by the menus and the HUD. No framework: the UI is
// small, and plain DOM keeps the bundle light and the frame loop predictable.

type Child = Node | string | null | undefined | false;

/** Create an element: el('div', 'cls other', 'text') or el('div', 'cls', [children]). */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string | null,
  content?: string | Child[] | null,
  attrs?: Record<string, string>,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (typeof content === 'string') e.textContent = content;
  else if (content) for (const c of content) if (c) e.append(c);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}

/** Escape text for use inside innerHTML templates. */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
}

/** '#rrggbb' for a 0xRRGGBB number. */
export function cssColor(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`;
}

/** m:ss (or h:mm:ss) for a number of seconds. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Set textContent only when it changed (keeps layout work off the frame loop). */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** Toggle a class only when needed. */
export function setClass(node: HTMLElement, cls: string, on: boolean): void {
  if (node.classList.contains(cls) !== on) node.classList.toggle(cls, on);
}

/** Inline SVG icons for the four resources, population and a few HUD glyphs (original artwork). */
export const GLYPH: Record<string, string> = {
  food: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 18c-4 0-7-3-7-6.5C3 8 5.5 6.5 7.5 6.5c1 0 1.8.4 2.5.9.7-.5 1.5-.9 2.5-.9 2 0 4.500 1.500 4.500 5C17 15 14 18 10 18z" fill="#e0564a"/><path d="M10 7.200C10 5 11 3.500 13 2.500" stroke="#6b4a2a" stroke-width="1.400" fill="none" stroke-linecap="round"/><path d="M10.300 5.200c1.700-.2 3-1.200 3.400-2.600-1.700.1-3 .9-3.400 2.600z" fill="#6fbf4f"/></svg>',
  wood: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="7" width="13" height="7" rx="3.500" fill="#9b6a3c"/><ellipse cx="15" cy="10.500" rx="3" ry="3.500" fill="#d9aa6e"/><ellipse cx="15" cy="10.500" rx="1.300" ry="1.600" fill="#9b6a3c"/><path d="M4 9.500h7M5 12h5" stroke="#6e4826" stroke-width="1" stroke-linecap="round"/></svg>',
  gold: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 15l2-6h8l2 6z" fill="#e9b62f"/><path d="M6 9l1.500-3.500h5L14 9z" fill="#ffd95e"/><path d="M4 15l2-6h8l2 6z" fill="none" stroke="#9a7412" stroke-width="1" stroke-linejoin="round"/></svg>',
  stone: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 15l1.500-6 4-3.500 5 .5 3.500 4.500-.5 4.500z" fill="#a9adb3"/><path d="M8.500 5.500L10 10l-5.500-1M10 10l7 .500M10 10l-1 5" stroke="#70747a" stroke-width="1" fill="none" stroke-linejoin="round"/></svg>',
  pop: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3l7 6h-2v7h-4v-4H9v4H5V9H3z" fill="#d8cdb4"/></svg>',
  villager: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="6" r="3.200" fill="#e2b48c"/><path d="M4.500 17c0-4 2.500-6 5.500-6s5.500 2 5.500 6z" fill="#cfc3aa"/><path d="M5.500 5.200h9L10 2.500z" fill="#caa552"/></svg>',
  clock: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.600"/><path d="M10 6v4.300l3 1.700" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round"/></svg>',
  menu: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5.500h14M3 10h14M3 14.500h14" stroke="currentColor" stroke-width="1.800" stroke-linecap="round"/></svg>',
  full: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 7.500V3h4.500M12.500 3H17v4.500M17 12.500V17h-4.500M7.500 17H3v-4.500" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  unfull: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.500 3v4.500H3M17 7.500h-4.500V3M12.500 17v-4.500H17M3 12.500h4.500V17" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sword: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.500 3l1.500 1.500-8 8-2-2z" fill="#cfd5df"/><path d="M5 11l4 4-1.500 1.500L6 15l-2 2-1-1 2-2-1.500-1.500z" fill="#8a623c"/></svg>',
  shield: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.500l6 2v5c0 4-2.600 6.600-6 8-3.400-1.400-6-4-6-8v-5z" fill="#8f9bb0"/><path d="M10 4.500v11" stroke="#5b6170" stroke-width="1.200"/></svg>',
  bow: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3c7 2 9 8 5 14" fill="none" stroke="#b08a5a" stroke-width="1.800" stroke-linecap="round"/><path d="M5 3l5 14" stroke="#ddd" stroke-width="0.800"/><path d="M3 11h12l-2.500-2M15 11l-2.500 2" stroke="#cfd5df" stroke-width="1.300" fill="none" stroke-linecap="round"/></svg>',
  range: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.200" fill="none" stroke="#cfd5df" stroke-width="1.500"/><circle cx="10" cy="10" r="3.800" fill="none" stroke="#cfd5df" stroke-width="1.300"/><circle cx="10" cy="10" r="1.500" fill="#e0564a"/></svg>',
  boot: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3h5v8l5 2.500V16H6z" fill="#b08a5a"/><path d="M6 16h10v1.500H6z" fill="#5c3d24"/></svg>',
  star: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.500l2.300 4.800 5.200.7-3.800 3.600.9 5.200L10 14.300 5.400 16.800l.9-5.200L2.500 8l5.200-.7z" fill="#ffd95a"/></svg>',
};
