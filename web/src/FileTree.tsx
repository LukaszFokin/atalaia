// The project's files beside the terminal: a tree read one folder at a time, and a file's text in a tab.

import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DirEntry, FileText } from '../../shared/src/protocol.ts';
import { api, type TreeSource } from './api.ts';
import { Icon } from './Icons.tsx';

const CodeEditor = lazy(() => import('./CodeEditor.tsx'));

const keyOf = (src: TreeSource) => ('session' in src ? 's' + src.session : 'p' + src.project);

/** Folders open in each tree, kept while the page is open so switching tabs keeps them. */
const opened = new Map<string, Set<string>>();

/** Each changed path and its letter (M, A, D, R), plus a dot for the folders holding one. */
export type Marks = Map<string, string>;

export function marksOf(files: { path: string; op: string }[]): Marks {
  const m: Marks = new Map();
  const letter: Record<string, string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' };
  for (const f of files) {
    m.set(f.path, letter[f.op] ?? 'M');
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (!m.has(dir)) m.set(dir, '•');
    }
  }
  return m;
}

export function FileTree({ src, marks, selected, onOpen }: { src: TreeSource; marks: Marks; selected: string | null; onOpen: (path: string) => void }) {
  const key = keyOf(src);
  const [open, setOpen] = useState<Set<string>>(() => opened.get(key) ?? new Set());
  const [dirs, setDirs] = useState<Map<string, DirEntry[] | string>>(new Map());
  const [filter, setFilter] = useState('');
  useEffect(() => {
    setOpen(opened.get(key) ?? new Set());
    setDirs(new Map());
  }, [key]);
  useEffect(() => {
    opened.set(key, open);
  }, [key, open]);
  // Load the root and every open folder not loaded yet; reload them every few seconds (agents add files).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    let live = true;
    for (const path of ['', ...open]) {
      api.tree(src, path).then(
        (d) => live && setDirs((m) => new Map(m).set(path, d.entries)),
        (err: Error) => live && setDirs((m) => new Map(m).set(path, err.message)),
      );
    }
    return () => {
      live = false;
    };
  }, [key, open, tick]);

  const toggle = (path: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  const q = filter.trim().toLowerCase();
  const rows: ReactNode[] = [];
  const walk = (path: string, depth: number) => {
    const list = dirs.get(path);
    if (typeof list === 'string') {
      rows.push(<p key={'e:' + path} className="tree-note error" style={{ paddingLeft: 8 + depth * 14 }}>{list}</p>);
      return;
    }
    if (!list) {
      if (path === '') rows.push(<p key="loading" className="tree-note muted">Carregando…</p>);
      return;
    }
    for (const e of list) {
      const p = path ? path + '/' + e.name : e.name;
      const mark = marks.get(p) ?? '';
      if (e.dir) {
        const isOpen = open.has(p);
        rows.push(
          <button key={p} className="tree-row" style={{ paddingLeft: 4 + depth * 14 }} onClick={() => toggle(p)} aria-expanded={isOpen} title={p}>
            <span className="tree-ic">
              <Icon name={isOpen ? 'down' : 'right'} size={12} />
            </span>
            <span className="tree-ic">
              <Icon name="folder" />
            </span>
            <span className="tree-name">{e.name}</span>
            {mark && <span className="tree-mark dot" aria-label="tem alterações" />}
          </button>,
        );
        if (isOpen) walk(p, depth + 1);
      } else {
        if (q && !e.name.toLowerCase().includes(q)) continue;
        rows.push(
          <button key={p} className={'tree-row' + (selected === p ? ' on' : '')} style={{ paddingLeft: 22 + depth * 14 }} onClick={() => onOpen(p)} title={p}>
            <span className="tree-ic">
              <Icon name="file" />
            </span>
            <span className="tree-name">{e.name}</span>
            {mark && <span className={'tree-mark ' + mark}>{mark}</span>}
          </button>,
        );
      }
    }
  };
  walk('', 0);

  return (
    <div className="tree">
      <input className="input tree-filter" type="search" placeholder="Filtrar arquivos abertos" aria-label="Filtrar arquivos" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="tree-body" role="tree" aria-label="Arquivos do projeto">
        {rows}
      </div>
    </div>
  );
}

/**
 * Edits not saved yet, by file, kept while the page is open so switching tabs keeps them; `base` is
 * the version the edit started from, so a change on disk meanwhile is caught even after a tab switch.
 */
const drafts = new Map<string, { text: string; base: string | null }>();

/** Whether a file has edits not saved yet (for the tab's dot). */
export const hasDraft = (src: TreeSource, path: string): boolean => drafts.has(keyOf(src) + ':' + path);

/** A project file in a tab: its text colored by language, editable; ⌘S saves. */
export function FileView({ src, path }: { src: TreeSource; path: string }) {
  const [file, setFile] = useState<FileText | null>(null);
  const [error, setError] = useState('');
  const key = keyOf(src) + ':' + path;
  const [draft, setDraftState] = useState<string | null>(() => drafts.get(key)?.text ?? null);
  /** The file changed on disk while you were editing it. */
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const setDraft = (d: string | null) => {
    if (d === null) drafts.delete(key);
    else drafts.set(key, { text: d, base: drafts.get(key)?.base ?? fileRef.current?.version ?? null });
    setDraftState(d);
  };
  const fileRef = useRef(file);
  fileRef.current = file;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    let live = true;
    setFile(null);
    setError('');
    setConflict(false);
    setSaveError('');
    setDraftState(drafts.get(key)?.text ?? null);
    const load = (first: boolean) =>
      api.readFile(src, path).then(
        (f) => {
          if (!live) return;
          const cur = fileRef.current;
          const editing = drafts.get(key);
          // Changed on disk (an agent wrote it) since your edit began: say so, and keep your text.
          if (editing) {
            if (first) setFile(f);
            if (f.version !== editing.base) setConflict(true);
            return;
          }
          // Not editing: follow the disk.
          if (first || !cur || f.version !== cur.version) setFile(f);
        },
        (err: Error) => live && first && setError(err.message),
      );
    void load(true);
    const t = setInterval(() => void load(false), 3000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [key]);

  const save = async (overwrite = false) => {
    const f = fileRef.current;
    const text = draftRef.current;
    if (!f?.version || text === null || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const version = overwrite ? (await api.readFile(src, path)).version ?? '' : drafts.get(key)?.base ?? f.version;
      const saved = await api.saveFile(src, path, text, version);
      setFile(saved);
      setDraft(null);
      setConflict(false);
    } catch (err) {
      if ((err as { status?: number }).status === 409) setConflict(true);
      else setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const discard = async () => {
    setDraft(null);
    setConflict(false);
    setSaveError('');
    setFile(await api.readFile(src, path).catch(() => fileRef.current));
  };

  if (error) return <p className="error file-msg">{error}</p>;
  if (!file) return <p className="muted file-msg">Carregando…</p>;
  if (file.kind === 'binary') return <p className="muted file-msg">Arquivo binário: sem prévia.</p>;
  const editable = !!file.version && !file.truncated;
  const dirty = draft !== null && draft !== file.text;
  return (
    <div className="file-body">
      {(dirty || conflict || saveError) && (
        <div className={'file-bar' + (conflict ? ' conflict' : '')} role="status">
          <span className="file-bar-text">
            {conflict ? 'O arquivo mudou no disco enquanto você editava.' : saveError || 'Alterado, não salvo.'}
          </span>
          {conflict ? (
            <>
              <button className="btn small" onClick={() => void discard()}>Descartar minhas mudanças</button>
              <button className="btn small primary" disabled={saving} onClick={() => void save(true)}>Salvar por cima</button>
            </>
          ) : (
            <>
              <button className="btn small" onClick={() => void discard()}>Descartar</button>
              <button className="btn small primary" disabled={saving} onClick={() => void save()}>{saving ? 'Salvando…' : 'Salvar'} <span className="kbd-hint">⌘S</span></button>
            </>
          )}
        </div>
      )}
      <Suspense fallback={<p className="muted file-msg">Carregando…</p>}>
        <CodeEditor
          path={path}
          text={draft ?? file.text}
          readOnly={!editable}
          onChange={(t) => setDraft(t === file.text ? null : t)}
          onSave={() => void save()}
        />
      </Suspense>
      {file.truncated && <p className="muted file-msg">Arquivo grande: mostrando só o começo, sem edição.</p>}
    </div>
  );
}
