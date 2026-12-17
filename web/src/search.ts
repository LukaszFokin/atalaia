import type { PastSession, SessionInfo, Workspace } from '../../shared/src/protocol.ts';

/** Minúsculas e sem acento: "Sessão" acha "sessao" e vice-versa. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Tudo o que identifica uma sessão para a busca, além do nome. */
function sessionText(s: SessionInfo): string[] {
  return [s.agent ?? '', s.command, s.cwd, s.folder, s.worktree?.branch ?? '', ...s.pulls.map((p) => `#${p.number} ${p.title} ${p.branch}`)];
}

function pastText(p: PastSession): string[] {
  return [p.agent ?? '', p.command, p.cwd, p.branch ?? ''];
}

/**
 * Os itens em que aparecem todos os termos da busca, na ordem em que você recebe.
 * O nome pesa mais: quem começa com o primeiro termo vem antes, depois quem tem todos no nome.
 */
function search<T extends { name: string; workspaceId: string | null }>(items: T[], text: (t: T) => string[], workspaces: Workspace[], query: string): T[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return items;
  const wsById = new Map(workspaces.map((w) => [w.id, w]));
  const hits: { item: T; rank: number; at: number }[] = [];
  items.forEach((item, at) => {
    const ws = item.workspaceId ? wsById.get(item.workspaceId) : undefined;
    const all = fold([item.name, ...text(item), ws?.name ?? ''].join('\n'));
    if (!terms.every((t) => all.includes(t))) return;
    const name = fold(item.name);
    const rank = name.startsWith(terms[0]!) ? 0 : terms.every((t) => name.includes(t)) ? 1 : 2;
    hits.push({ item, rank, at });
  });
  return hits.sort((a, b) => a.rank - b.rank || a.at - b.at).map((h) => h.item);
}

export function searchSessions(sessions: SessionInfo[], workspaces: Workspace[], query: string): SessionInfo[] {
  return search(sessions, sessionText, workspaces, query);
}

/** Sessões que você removeu, pelo nome, pasta, comando, branch ou workspace. */
export function searchPast(past: PastSession[], workspaces: Workspace[], query: string): PastSession[] {
  return search(past, pastText, workspaces, query);
}
