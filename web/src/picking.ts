/** Sessions picked in the sidebar to act on together (⌘ click toggles one, ⇧ click a range). */

/**
 * The selection after a click on `id`. With `range` and an anchor still in `order`, everything
 * between the anchor and `id` is added; otherwise `id` is toggled.
 */
export function pickSession(picked: ReadonlySet<string>, order: readonly string[], id: string, anchor: string | null, range: boolean): Set<string> {
  const next = new Set(picked);
  const from = range && anchor ? order.indexOf(anchor) : -1;
  const to = order.indexOf(id);
  if (from >= 0 && to >= 0) {
    for (const x of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(x);
  } else if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** The selection without sessions that are gone; the same set when nothing left. */
export function prunePicked(picked: ReadonlySet<string>, existing: Iterable<string>): ReadonlySet<string> {
  const ids = new Set(existing);
  return [...picked].every((id) => ids.has(id)) ? picked : new Set([...picked].filter((id) => ids.has(id)));
}
