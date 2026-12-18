// The terminals on screen, as a tree of splits: each split cuts its space in half, side by side
// ('v', a vertical line between them) or one above the other ('h'). At most MAX_PANES terminals.
// Kept in localStorage across reloads.

export type Dir = 'v' | 'h';
/** `r`: the share of `a`, when you set it by dragging the divider; without it, every pane in a row gets the same. */
export type Node = { t: 'pane'; id: string } | { t: 'split'; dir: Dir; a: Node; b: Node; r?: number };
export interface Layout {
  root: Node | null;
  /** The session whose pane has the keyboard. */
  focus: string | null;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MAX_PANES = 4;
const KEY = 'torre.layout';

/** The sessions on screen, in reading order (left to right, top to bottom). */
export function leaves(n: Node | null): string[] {
  if (!n) return [];
  return n.t === 'pane' ? [n.id] : [...leaves(n.a), ...leaves(n.b)];
}

/** How many panes a node puts side by side in that direction (so a row of three splits in thirds). */
function weight(n: Node, dir: Dir): number {
  return n.t === 'split' && n.dir === dir ? weight(n.a, dir) + weight(n.b, dir) : 1;
}

/** The share of a split that goes to its first half. */
export function ratio(n: Extract<Node, { t: 'split' }>): number {
  if (n.r !== undefined) return n.r;
  const a = weight(n.a, n.dir);
  return a / (a + weight(n.b, n.dir));
}

/** Where each pane goes, in percent of the whole area. */
export function rects(n: Node | null, r: Rect = { x: 0, y: 0, w: 100, h: 100 }, out = new Map<string, Rect>()): Map<string, Rect> {
  if (!n) return out;
  if (n.t === 'pane') {
    out.set(n.id, r);
    return out;
  }
  const f = ratio(n);
  if (n.dir === 'v') {
    rects(n.a, { ...r, w: r.w * f }, out);
    rects(n.b, { ...r, x: r.x + r.w * f, w: r.w * (1 - f) }, out);
  } else {
    rects(n.a, { ...r, h: r.h * f }, out);
    rects(n.b, { ...r, y: r.y + r.h * f, h: r.h * (1 - f) }, out);
  }
  return out;
}

/** A divider between the two halves of a split: `path` finds the split ('a'/'b' from the top), `area` is all of it. */
export interface Divider {
  path: string;
  dir: Dir;
  area: Rect;
  /** Where the line is, as a share of the area. */
  at: number;
}

export function dividers(n: Node | null, r: Rect = { x: 0, y: 0, w: 100, h: 100 }, path = '', out: Divider[] = []): Divider[] {
  if (!n || n.t === 'pane') return out;
  const f = ratio(n);
  out.push({ path, dir: n.dir, area: r, at: f });
  if (n.dir === 'v') {
    dividers(n.a, { ...r, w: r.w * f }, path + 'a', out);
    dividers(n.b, { ...r, x: r.x + r.w * f, w: r.w * (1 - f) }, path + 'b', out);
  } else {
    dividers(n.a, { ...r, h: r.h * f }, path + 'a', out);
    dividers(n.b, { ...r, y: r.y + r.h * f, h: r.h * (1 - f) }, path + 'b', out);
  }
  return out;
}

export const MIN_RATIO = 0.15;

/** Move the divider of the split at `path` (null: back to equal shares). Kept between 15% and 85%. */
export function setRatio(l: Layout, path: string, r: number | null): Layout {
  const go = (n: Node, p: string): Node => {
    if (n.t === 'pane') return n;
    if (p === '') {
      const { r: _old, ...rest } = n;
      return r === null ? rest : { ...rest, r: Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, r)) };
    }
    return p[0] === 'a' ? { ...n, a: go(n.a, p.slice(1)) } : { ...n, b: go(n.b, p.slice(1)) };
  };
  return l.root ? { ...l, root: go(l.root, path) } : l;
}

function map(n: Node, f: (leaf: { t: 'pane'; id: string }) => Node): Node {
  return n.t === 'pane' ? f(n) : { ...n, a: map(n.a, f), b: map(n.b, f) };
}

/**
 * Show a session. Already on screen: it gets the keyboard. With `split`, the focused pane is cut in
 * two and the session goes in the new half. Otherwise it takes the focused pane's place.
 */
export function place(l: Layout, id: string, split: Dir | null): Layout {
  const ids = leaves(l.root);
  if (ids.includes(id)) return { ...l, focus: id };
  if (!l.root) return { root: { t: 'pane', id }, focus: id };
  const target = l.focus && ids.includes(l.focus) ? l.focus : ids[0]!;
  if (split && ids.length < MAX_PANES) {
    return { root: map(l.root, (p) => (p.id === target ? { t: 'split', dir: split, a: p, b: { t: 'pane', id } } : p)), focus: id };
  }
  return { root: map(l.root, (p) => (p.id === target ? { t: 'pane', id } : p)), focus: id };
}

function without(n: Node, id: string): Node | null {
  if (n.t === 'pane') return n.id === id ? null : n;
  const a = without(n.a, id);
  const b = without(n.b, id);
  if (!a) return b;
  if (!b) return a;
  return { ...n, a, b };
}

/** Take a pane off the screen; its half goes to its neighbour, and so does the keyboard. */
export function unplace(l: Layout, id: string): Layout {
  const ids = leaves(l.root);
  const i = ids.indexOf(id);
  if (i < 0 || !l.root) return l;
  const root = without(l.root, id);
  const left = leaves(root);
  const focus = l.focus === id ? left[Math.min(i, left.length - 1)] ?? null : l.focus;
  return { root, focus };
}

/** Where a dragged pane lands on another: in its place (they trade), or beside it on one side. */
export type Spot = 'swap' | 'left' | 'right' | 'top' | 'bottom';

/** Move pane `id` onto pane `target` (dragged by its title bar). It keeps the keyboard. */
export function movePane(l: Layout, id: string, target: string, spot: Spot): Layout {
  const ids = leaves(l.root);
  if (!l.root || id === target || !ids.includes(id) || !ids.includes(target)) return l;
  if (spot === 'swap') {
    return { root: map(l.root, (p) => (p.id === id ? { t: 'pane', id: target } : p.id === target ? { t: 'pane', id } : p)), focus: id };
  }
  const rest = without(l.root, id)!;
  const moved: Node = { t: 'pane', id };
  const dir: Dir = spot === 'left' || spot === 'right' ? 'v' : 'h';
  const first = spot === 'left' || spot === 'top';
  return { root: map(rest, (p) => (p.id === target ? { t: 'split', dir, a: first ? moved : p, b: first ? p : moved } : p)), focus: id };
}

/**
 * Put session `id`, not on screen yet, onto pane `target` (dragged in from the sidebar): beside it,
 * or in its place. With the screen full it can only take a place. It gets the keyboard.
 */
export function insertPane(l: Layout, id: string, target: string, spot: Spot): Layout {
  const ids = leaves(l.root);
  if (!l.root || ids.includes(id) || !ids.includes(target)) return l;
  const moved: Node = { t: 'pane', id };
  if (spot === 'swap' || ids.length >= MAX_PANES) return { root: map(l.root, (p) => (p.id === target ? moved : p)), focus: id };
  const dir: Dir = spot === 'left' || spot === 'right' ? 'v' : 'h';
  const first = spot === 'left' || spot === 'top';
  return { root: map(l.root, (p) => (p.id === target ? { t: 'split', dir, a: first ? moved : p, b: first ? p : moved } : p)), focus: id };
}

/**
 * Put a whole split (`node`, none of it on screen yet) beside pane `target`, on side `spot`: a tab
 * dragged onto another tab's terminal. Too many panes, or a pane already here: no change.
 */
export function insertTree(l: Layout, node: Node, target: string, spot: Exclude<Spot, 'swap'>, focus: string | null = null): Layout {
  const ids = leaves(l.root);
  const adding = leaves(node);
  if (!l.root || !ids.includes(target) || adding.some((id) => ids.includes(id)) || ids.length + adding.length > MAX_PANES) return l;
  const dir: Dir = spot === 'left' || spot === 'right' ? 'v' : 'h';
  const first = spot === 'left' || spot === 'top';
  const root = map(l.root, (p) => (p.id === target ? { t: 'split', dir, a: first ? node : p, b: first ? p : node } : p));
  return { root, focus: focus && adding.includes(focus) ? focus : adding[0]! };
}

/** The pane edge nearest the pointer: where a dragged tab goes (it never takes a terminal's place). */
export function sideAt(x: number, y: number, w: number, h: number): Exclude<Spot, 'swap'> {
  const edges: [Exclude<Spot, 'swap'>, number][] = [['left', x / w], ['right', 1 - x / w], ['top', y / h], ['bottom', 1 - y / h]];
  return edges.reduce((m, e) => (e[1] < m[1] ? e : m))[0];
}

/** Which spot of a pane the pointer is over: near an edge (a quarter of the way in), that side; else the middle. */
export function spotAt(x: number, y: number, w: number, h: number): Spot {
  const fx = x / w;
  const fy = y / h;
  const edges: [Spot, number][] = [['left', fx], ['right', 1 - fx], ['top', fy], ['bottom', 1 - fy]];
  const [side, d] = edges.reduce((m, e) => (e[1] < m[1] ? e : m));
  return d < 0.25 ? side : 'swap';
}

function valid(n: unknown, depth = 0): n is Node {
  if (!n || typeof n !== 'object' || depth > MAX_PANES) return false;
  const x = n as Record<string, unknown>;
  if (x.t === 'pane') return typeof x.id === 'string';
  const r = x.r === undefined || (typeof x.r === 'number' && x.r > 0 && x.r < 1);
  return x.t === 'split' && (x.dir === 'v' || x.dir === 'h') && r && valid(x.a, depth + 1) && valid(x.b, depth + 1);
}

/** A saved layout; the older flat list of panes becomes side-by-side splits. */
export function parseLayout(text: string | null): Layout {
  try {
    const l = JSON.parse(text ?? '') as { root?: unknown; panes?: unknown; focus?: unknown };
    let root: Node | null = null;
    if (valid(l.root) && leaves(l.root).length <= MAX_PANES) root = l.root;
    else if (Array.isArray(l.panes) && l.panes.every((p) => typeof p === 'string')) {
      for (const id of (l.panes as string[]).slice(0, MAX_PANES)) {
        root = root ? { t: 'split', dir: 'v', a: root, b: { t: 'pane', id } } : { t: 'pane', id };
      }
    }
    const ids = leaves(root);
    return { root, focus: typeof l.focus === 'string' && ids.includes(l.focus) ? l.focus : ids[0] ?? null };
  } catch {
    return { root: null, focus: null };
  }
}

export const loadLayout = (): Layout => parseLayout(localStorage.getItem(KEY));
export const saveLayout = (l: Layout): void => localStorage.setItem(KEY, JSON.stringify(l));

export type Arrow = 'left' | 'right' | 'up' | 'down';

/**
 * The pane next to `from` in that direction: among the panes on that side that share some of its
 * edge, the nearest, then the one sharing the most. Null at the edge of the screen.
 */
export function neighbour(l: Layout, from: string, dir: Arrow): string | null {
  const all = rects(l.root);
  const f = all.get(from);
  if (!f) return null;
  const eps = 0.001;
  let best: { id: string; dist: number; overlap: number } | null = null;
  for (const [id, r] of all) {
    if (id === from) continue;
    const horizontal = dir === 'left' || dir === 'right';
    const dist =
      dir === 'left' ? f.x - (r.x + r.w)
      : dir === 'right' ? r.x - (f.x + f.w)
      : dir === 'up' ? f.y - (r.y + r.h)
      : r.y - (f.y + f.h);
    if (dist < -eps) continue;
    const overlap = horizontal
      ? Math.min(f.y + f.h, r.y + r.h) - Math.max(f.y, r.y)
      : Math.min(f.x + f.w, r.x + r.w) - Math.max(f.x, r.x);
    if (overlap <= eps) continue;
    if (!best || dist < best.dist - eps || (Math.abs(dist - best.dist) <= eps && overlap > best.overlap)) best = { id, dist, overlap };
  }
  return best?.id ?? null;
}
