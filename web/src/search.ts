import type { SessionInfo, Workspace } from '../../shared/src/protocol.ts';

/** Minúsculas e sem acento: "Sessão" acha "sessao" e vice-versa. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Tudo o que identifica uma sessão para a busca, além do nome. */
function haystack(s: SessionInfo, ws: Workspace | undefined): string {
  return fold(
    [
      s.name,
      s.agent ?? '',
      s.command,
      s.cwd,
      s.folder,
      s.worktree?.branch ?? '',
      ws?.name ?? '',
      ...s.pulls.map((p) => `#${p.number} ${p.title} ${p.branch}`),
    ].join('\n'),
  );
}

/**
 * As sessões em que aparecem todos os termos da busca, na ordem em que você recebe.
 * O nome pesa mais: quem começa com o primeiro termo vem antes, depois quem tem todos no nome.
 */
export function searchSessions(sessions: SessionInfo[], workspaces: Workspace[], query: string): SessionInfo[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return sessions;
  const wsById = new Map(workspaces.map((w) => [w.id, w]));
  const hits: { s: SessionInfo; rank: number; at: number }[] = [];
  sessions.forEach((s, at) => {
    const all = haystack(s, s.workspaceId ? wsById.get(s.workspaceId) : undefined);
    if (!terms.every((t) => all.includes(t))) return;
    const name = fold(s.name);
    const rank = name.startsWith(terms[0]!) ? 0 : terms.every((t) => name.includes(t)) ? 1 : 2;
    hits.push({ s, rank, at });
  });
  return hits.sort((a, b) => a.rank - b.rank || a.at - b.at).map((h) => h.s);
}
