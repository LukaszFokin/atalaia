import { useEffect, useRef, useState } from 'react';
import { PROMPT_TEXT_MAX, PROMPTS_MAX, type SavedPrompt, type SessionInfo } from '../../shared/src/protocol.ts';
import { api } from './api.ts';
import { useSettings } from './prefs.ts';
import { searchPrompts } from './search.ts';
import { termCommand } from './Terminal.tsx';

export function newPromptId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** An agent takes a queued message; a shell or command does not have a queue. */
function queues(s: SessionInfo | null): boolean {
  return !!s && s.kind === 'agent' && s.status !== 'exited';
}

/**
 * Saved prompts (⌘P): Enter types the chosen one into the focused terminal without sending it, so it can
 * be edited first; ⇧Enter puts it in the agent's queue instead.
 */
export function PromptPicker({ session, onClose, onManage, toast }: {
  session: SessionInfo | null;
  onClose: () => void;
  onManage: () => void;
  toast: (text: string, kind?: 'info' | 'error') => void;
}) {
  const { prompts } = useSettings();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const hits = searchPrompts(prompts, query);
  const pick = Math.min(at, Math.max(0, hits.length - 1));
  const canQueue = queues(session);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (before?.isConnected) before.focus();
    };
  }, []);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [pick, query]);

  const use = (p: SavedPrompt, queue: boolean) => {
    if (!session) return;
    if (queue) {
      if (!canQueue) return toast('A Fila é só para sessões com um agente rodando.', 'error');
      onClose();
      api.enqueue(session.id, p.text).then(
        () => toast(session.state === 'working' ? `"${p.name}" na Fila: vai quando o agente terminar de responder.` : `"${p.name}" enviado.`),
        (err: Error) => toast(err.message, 'error'),
      );
      return;
    }
    onClose();
    // After the picker is gone and the terminal has the keyboard again.
    requestAnimationFrame(() => termCommand({ paste: p.text }));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (hits.length) setAt((pick + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const p = hits[pick];
      if (p) use(p, e.shiftKey);
    }
  };

  return (
    <div className="overlay search-overlay" onMouseDown={onClose}>
      <div className="session-search prompt-picker" role="dialog" aria-modal="true" aria-label="Prompts salvos" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="input search-input"
          role="combobox"
          aria-expanded="true"
          aria-controls="prompt-hits"
          aria-activedescendant={hits[pick] ? `prompt-${hits[pick]!.id}` : undefined}
          aria-label="Buscar prompt"
          placeholder={session ? `Prompt para ${session.name}` : 'Abra uma sessão para usar um prompt'}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKeyDown}
          spellCheck={false}
          autoComplete="off"
        />
        {hits.length ? (
          <ul ref={list} id="prompt-hits" className="search-hits" role="listbox" aria-label="Prompts">
            {hits.map((p, i) => (
              <li
                key={p.id}
                id={`prompt-${p.id}`}
                role="option"
                aria-selected={i === pick}
                className={'search-hit prompt-hit' + (i === pick ? ' on' : '')}
                onMouseMove={() => i !== pick && setAt(i)}
                onClick={(e) => use(p, e.shiftKey)}
              >
                <span className="search-name">{p.name}</span>
                <span className="search-where muted">{p.text.replace(/\s+/g, ' ')}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="search-empty muted">{prompts.length ? 'Nenhum prompt com esses termos.' : 'Nenhum prompt salvo ainda.'}</p>
        )}
        <div className="prompt-foot muted">
          <span>
            <kbd>Enter</kbd> insere no terminal{canQueue && <>, <kbd>⇧Enter</kbd> põe na Fila</>}
          </span>
          <span className="spacer" />
          <button className="link" onClick={onManage}>
            {prompts.length ? 'Gerenciar prompts' : 'Criar um prompt'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** In the queue panel: the saved prompts, one click each to queue. */
export function QueuePrompts({ session, toast }: { session: SessionInfo; toast: (text: string, kind?: 'info' | 'error') => void }) {
  const { prompts } = useSettings();
  if (!prompts.length) return null;
  return (
    <div className="queue-prompts">
      <span className="muted">Prompts salvos</span>
      <div className="queue-prompt-list">
        {prompts.map((p) => (
          <button key={p.id} className="chip" title={p.text} onClick={() => api.enqueue(session.id, p.text).catch((err: Error) => toast(err.message, 'error'))}>
            {p.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Configurações › Prompts: create, change and remove saved prompts. */
export function PromptsSettings({ prompts, save }: { prompts: SavedPrompt[]; save: (list: SavedPrompt[]) => void }) {
  const [editing, setEditing] = useState<SavedPrompt | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const put = (p: SavedPrompt) => {
    const known = prompts.some((x) => x.id === p.id);
    save(known ? prompts.map((x) => (x.id === p.id ? p : x)) : [...prompts, p]);
    setEditing(null);
  };
  return (
    <div className="prompts-settings">
      <p className="set-hint prompts-intro">
        Mensagens que você manda sempre aos agentes ("roda os testes e corrige o que quebrar", "abre o PR"). Na sessão, ⌘P (⌥P no navegador) mostra a lista: Enter insere no terminal, ⇧Enter põe na Fila. Na Fila elas também aparecem.
      </p>
      {prompts.length > 0 && (
        <ul className="prompt-list">
          {prompts.map((p) =>
            editing?.id === p.id ? (
              <li key={p.id}>
                <PromptForm initial={p} onSave={put} onCancel={() => setEditing(null)} />
              </li>
            ) : (
              <li key={p.id} className="prompt-row">
                <div className="prompt-main">
                  <span className="prompt-name">{p.name}</span>
                  <span className="prompt-text muted">{p.text}</span>
                </div>
                {asking === p.id ? (
                  <>
                    <button className="btn danger small" onClick={() => { save(prompts.filter((x) => x.id !== p.id)); setAsking(null); }}>Apagar</button>
                    <button className="btn quiet small" onClick={() => setAsking(null)}>Cancelar</button>
                  </>
                ) : (
                  <>
                    <button className="btn quiet small" onClick={() => setEditing(p)}>Editar</button>
                    <button className="btn quiet small" onClick={() => setAsking(p.id)} aria-label={`Apagar ${p.name}`}>Apagar</button>
                  </>
                )}
              </li>
            ),
          )}
        </ul>
      )}
      {editing && !prompts.some((x) => x.id === editing.id) ? (
        <PromptForm initial={editing} onSave={put} onCancel={() => setEditing(null)} />
      ) : (
        prompts.length < PROMPTS_MAX && (
          <button className="btn" onClick={() => setEditing({ id: newPromptId(), name: '', text: '' })}>
            Novo prompt
          </button>
        )
      )}
    </div>
  );
}

function PromptForm({ initial, onSave, onCancel }: { initial: SavedPrompt; onSave: (p: SavedPrompt) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial.name);
  const [text, setText] = useState(initial.text);
  const ok = name.trim() && text.trim() && text.length <= PROMPT_TEXT_MAX;
  return (
    <form
      className="prompt-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSave({ id: initial.id, name: name.trim(), text: text.trim() });
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <input className="input" autoFocus placeholder="Nome (ex.: Testes)" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <textarea className="input" rows={4} placeholder="O que mandar ao agente" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="prompt-form-actions">
        <span className="spacer" />
        <button type="button" className="btn quiet" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="btn primary" disabled={!ok}>Salvar</button>
      </div>
    </form>
  );
}
