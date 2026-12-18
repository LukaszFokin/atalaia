// Back and forward between the places you were (⌘[ and ⌘]): a tab, and in a session tab the
// terminal that had the keyboard. Places whose tab was closed since are skipped.

export interface Place {
  tab: string;
  /** The focused pane, in a session tab. */
  pane: string | null;
}

export interface Trail {
  back: Place[];
  at: Place | null;
  forward: Place[];
}

export const NO_TRAIL: Trail = { back: [], at: null, forward: [] };

const MAX = 50;

const same = (a: Place | null, b: Place | null) => !!a && !!b && a.tab === b.tab && a.pane === b.pane;

/** You went somewhere new: it goes on the trail and what was ahead is dropped, as in a browser. */
export function visit(t: Trail, p: Place): Trail {
  if (same(t.at, p)) return t;
  if (!t.at) return { ...t, at: p };
  return { back: [...t.back, t.at].slice(-MAX), at: p, forward: [] };
}

/** One step back (-1) or forward (1), past places that no longer exist. Null when there is none. */
export function step(t: Trail, dir: -1 | 1, exists: (p: Place) => boolean): { trail: Trail; place: Place } | null {
  const from = dir < 0 ? [...t.back] : [...t.forward];
  const skipped: Place[] = [];
  while (from.length) {
    const p = dir < 0 ? from.pop()! : from.shift()!;
    if (!exists(p) || same(p, t.at)) {
      skipped.push(p);
      continue;
    }
    const passed = t.at ? [t.at] : [];
    const trail =
      dir < 0
        ? { back: from, at: p, forward: [...passed, ...t.forward] }
        : { back: [...t.back, ...passed], at: p, forward: from };
    return { trail, place: p };
  }
  return null;
}
