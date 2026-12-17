import { useSyncExternalStore } from 'react';

/**
 * A review of a session's changes, like a pull request review on GitHub: comments on lines of the
 * changed files pile up as pending, then go to the agent together as one message. Pending comments
 * are kept in this browser (localStorage), so a reload does not lose them.
 */
export interface ReviewComment {
  id: string;
  path: string;
  /** Which version the lines are in: the file now, or (removed lines) as it was. */
  side: 'new' | 'old';
  start: number;
  end: number;
  /** The lines commented on, as they read in the diff. */
  quote: string[];
  text: string;
  at: number;
}

const KEY = 'atalaia.review.';
const listeners = new Set<() => void>();
const cache = new Map<string, ReviewComment[]>();
const EMPTY: ReviewComment[] = [];

function read(sessionId: string): ReviewComment[] {
  let list = cache.get(sessionId);
  if (list) return list;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY + sessionId) ?? '[]') as unknown;
    list = Array.isArray(raw) ? (raw as ReviewComment[]).filter((c) => c && typeof c.path === 'string' && typeof c.text === 'string') : [];
  } catch {
    list = [];
  }
  if (!list.length) list = EMPTY;
  cache.set(sessionId, list);
  return list;
}

function write(sessionId: string, list: ReviewComment[]): void {
  cache.set(sessionId, list.length ? list : EMPTY);
  try {
    if (list.length) localStorage.setItem(KEY + sessionId, JSON.stringify(list));
    else localStorage.removeItem(KEY + sessionId);
  } catch {}
  for (const l of listeners) l();
}

/** Another tab changed a review: read it again. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (!e.key?.startsWith(KEY)) return;
    cache.delete(e.key.slice(KEY.length));
    for (const l of listeners) l();
  });
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The pending comments of a session's review, kept up to date. */
export function useReview(sessionId: string): ReviewComment[] {
  return useSyncExternalStore(subscribe, () => read(sessionId));
}

export function addComment(sessionId: string, c: Omit<ReviewComment, 'id' | 'at'>): void {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  write(sessionId, sortComments([...read(sessionId), { ...c, id, at: Date.now() }]));
}

export function editComment(sessionId: string, id: string, text: string): void {
  write(sessionId, read(sessionId).map((c) => (c.id === id ? { ...c, text } : c)));
}

export function removeComment(sessionId: string, id: string): void {
  write(sessionId, read(sessionId).filter((c) => c.id !== id));
}

export function discardReview(sessionId: string): void {
  write(sessionId, []);
}

/** In file order, then line order, as a reviewer reads them. */
export function sortComments(list: ReviewComment[]): ReviewComment[] {
  return [...list].sort((a, b) => a.path.localeCompare(b.path) || a.start - b.start || (a.side === b.side ? 0 : a.side === 'old' ? -1 : 1) || a.at - b.at);
}

/** Where a comment is, as the agent reads it: src/app.ts:12 or src/app.ts:12-15. */
export function placeOf(c: Pick<ReviewComment, 'path' | 'side' | 'start' | 'end'>): string {
  const lines = c.start === c.end ? `${c.start}` : `${c.start}-${c.end}`;
  return `${c.path}:${lines}${c.side === 'old' ? ' (linhas removidas, numeração da versão anterior)' : ''}`;
}

/** How many quoted lines go with each comment; the place says the rest. */
const QUOTE_MAX = 4;

/** The one message the review becomes: each comment with where it is and the lines it is about, then the general one. */
export function reviewMessage(comments: ReviewComment[], general: string): string {
  const parts: string[] = [];
  const n = comments.length;
  parts.push(n ? `Review das suas mudanças, com ${n === 1 ? '1 comentário' : `${n} comentários`} em linhas dos arquivos. Ajuste o código conforme cada um:` : 'Review das suas mudanças:');
  sortComments(comments).forEach((c, i) => {
    const quote = c.quote.slice(0, QUOTE_MAX).map((l) => `   > ${l}`);
    if (c.quote.length > QUOTE_MAX) quote.push('   > …');
    parts.push([`${i + 1}. ${placeOf(c)}`, ...quote, ...c.text.trim().split('\n').map((l) => `   ${l}`)].join('\n'));
  });
  if (general.trim()) parts.push(n ? `Geral:\n${general.trim()}` : general.trim());
  return parts.join('\n\n');
}
