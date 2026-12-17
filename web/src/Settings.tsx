import { useEffect, useRef, useState } from 'react';
import type { EditorsResponse, Settings } from '../../shared/src/protocol.ts';
import { api, type NotifyPermission } from './api.ts';
import { browserTakes, comboFor, comboLabel, comboOf, IN_APP, KEY_DEFS, keyDefsHere, setRecording } from './keys.ts';
import { useSettings } from './prefs.ts';
import { PromptsSettings } from './Prompts.tsx';

export type Section = 'look' | 'terminal' | 'notices' | 'mac' | 'plan' | 'prompts' | 'keys';
const SECTIONS: [Section, string][] = [
  ['look', 'Aparência'],
  ['terminal', 'Terminal'],
  ['notices', 'Avisos'],
  ['mac', 'Mac'],
  ['plan', 'Plano'],
  ['prompts', 'Prompts'],
  ['keys', 'Atalhos'],
];

const FONTS: [string, string][] = [
  ['SF Mono', '"SF Mono", Menlo, Monaco, monospace'],
  ['Menlo', 'Menlo, Monaco, monospace'],
  ['MesloLGS NF', '"MesloLGS NF", Menlo, monospace'],
  ['Monaco', 'Monaco, Menlo, monospace'],
  ['JetBrains Mono', '"JetBrains Mono", "SF Mono", Menlo, monospace'],
  ['Fira Code', '"Fira Code", "SF Mono", Menlo, monospace'],
  ['Cascadia Code', '"Cascadia Code", "SF Mono", Menlo, monospace'],
  ['Courier New', '"Courier New", Courier, monospace'],
];

export function SettingsDialog({ start = 'look', onClose, permission, askPermission }: { start?: Section; onClose: () => void; permission: NotifyPermission; askPermission: () => void }) {
  const s = useSettings();
  const [section, setSection] = useState<Section>(start);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus();
    };
  }, []);
  const save = (patch: Partial<Settings>) => {
    setError('');
    api.saveSettings(patch).catch((err: Error) => setError(err.message));
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div ref={box} tabIndex={-1} className="settings" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <h2 id="settings-title">Configurações</h2>
          <button className="btn quiet small" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        <div className="settings-body">
          <ul className="settings-nav" role="tablist">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <button role="tab" aria-selected={section === id} className={'nav-item' + (section === id ? ' active' : '')} onClick={() => setSection(id)}>
                  {label}
                </button>
              </li>
            ))}
          </ul>
          <div className="settings-pane">
            {section === 'look' && <Look s={s} save={save} />}
            {section === 'terminal' && <TerminalPrefs s={s} save={save} />}
            {section === 'notices' && <Notices s={s} save={save} permission={permission} askPermission={askPermission} />}
            {section === 'mac' && <Mac s={s} save={save} />}
            {section === 'plan' && <Plan s={s} save={save} />}
            {section === 'prompts' && <PromptsSettings prompts={s.prompts} save={(prompts) => save({ prompts })} />}
            {section === 'keys' && <Keys s={s} save={save} />}
            {error && <p className="settings-error">{error}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

type Props = { s: Settings; save: (patch: Partial<Settings>) => void };

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-label">
        {label}
        {hint && <span className="set-hint">{hint}</span>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

function Look({ s, save }: Props) {
  const themes: [Settings['theme'], string][] = [
    ['dark', 'Escuro'],
    ['light', 'Claro'],
    ['system', 'Igual ao Mac'],
  ];
  return (
    <>
      <Row label="Tema" hint="“Igual ao Mac” troca sozinho quando o Mac muda entre claro e escuro.">
        <div className="chips" role="radiogroup" aria-label="Tema">
          {themes.map(([id, label]) => (
            <button key={id} role="radio" aria-checked={s.theme === id} className={'chip' + (s.theme === id ? ' on' : '')} onClick={() => save({ theme: id })}>
              {label}
            </button>
          ))}
        </div>
      </Row>
    </>
  );
}

function TerminalPrefs({ s, save }: Props) {
  const preset = FONTS.find(([, css]) => css === s.fontFamily);
  const [custom, setCustom] = useState(preset ? '' : s.fontFamily);
  const [other, setOther] = useState(!preset);
  return (
    <>
      <Row label="Fonte">
        <select
          className="input"
          value={other ? '' : s.fontFamily}
          onChange={(e) => {
            if (!e.target.value) return setOther(true);
            setOther(false);
            save({ fontFamily: e.target.value });
          }}
        >
          {FONTS.map(([name, css]) => (
            <option key={name} value={css}>{name}</option>
          ))}
          <option value="">Outra…</option>
        </select>
        {other && (
          <input
            className="input"
            placeholder="Nome da fonte, como está instalada no Mac"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onBlur={() => custom.trim() && save({ fontFamily: `"${custom.trim().replace(/"/g, '')}", "SF Mono", Menlo, monospace` })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        )}
      </Row>
      <Row label="Tamanho">
        <div className="stepper">
          <button className="btn small" aria-label="Diminuir" disabled={s.fontSize <= 9} onClick={() => save({ fontSize: s.fontSize - 1 })}>−</button>
          <span className="stepper-value">{s.fontSize} pt</span>
          <button className="btn small" aria-label="Aumentar" disabled={s.fontSize >= 28} onClick={() => save({ fontSize: s.fontSize + 1 })}>+</button>
        </div>
      </Row>
      <Row label="Espaço entre linhas">
        <select className="input narrow" value={String(s.lineHeight)} onChange={(e) => save({ lineHeight: Number(e.target.value) })}>
          {[1, 1.1, 1.2, 1.3, 1.4, 1.5].map((v) => (
            <option key={v} value={String(v)}>{v.toFixed(1).replace('.', ',')}</option>
          ))}
        </select>
      </Row>
      <Row label="Histórico" hint="Linhas que cada terminal guarda para rolar para cima.">
        <select className="input narrow" value={String(s.scrollback)} onChange={(e) => save({ scrollback: Number(e.target.value) })}>
          {[1000, 5000, 10000, 50000].map((v) => (
            <option key={v} value={String(v)}>{v.toLocaleString('pt-BR')} linhas</option>
          ))}
        </select>
      </Row>
      <Row label="Cursor">
        <label className="check plain">
          <input type="checkbox" checked={s.cursorBlink} onChange={(e) => save({ cursorBlink: e.target.checked })} />
          Piscando
        </label>
      </Row>
      <div className="term-sample" style={{ fontFamily: s.fontFamily, fontSize: s.fontSize, lineHeight: s.lineHeight }}>
        <span className="muted">~/projetos/loja</span> <span className="sample-branch">main</span>
        <br />❯ npm test
        <br />
        <span className="sample-ok">✓</span> 42 testes passaram em 1,8 s
      </div>
    </>
  );
}

function Plan({ s, save }: Props) {
  const [text, setText] = useState(s.quota.usd === null ? '' : String(s.quota.usd).replace('.', ','));
  useEffect(() => setText(s.quota.usd === null ? '' : String(s.quota.usd).replace('.', ',')), [s.quota.usd]);
  const commit = () => {
    const t = text.trim().replace(/\./g, '').replace(',', '.');
    const usd = t === '' ? null : Number(t);
    if (usd !== null && !(usd > 0)) return setText(s.quota.usd === null ? '' : String(s.quota.usd).replace('.', ','));
    if (usd !== s.quota.usd) save({ quota: { ...s.quota, usd } });
  };
  return (
    <>
      <p className="set-intro muted">
        Nos planos Pro e Max, o Claude informa sozinho os limites de 5 horas e da semana, e o Atalaia mostra quando cada um renova. No Enterprise com cota em dólares por mês, ele não informa:
        diga a cota aqui e o Atalaia compara com o custo estimado das conversas deste Mac.
      </p>
      <Row label="Cota mensal" hint="Em dólares. Vazio: sem cota.">
        <label className="quota-field">
          <span>US$</span>
          <input
            type="text"
            className="input"
            inputMode="decimal"
            placeholder="sem cota"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
            aria-label="Cota mensal em dólares"
          />
        </label>
      </Row>
      <Row label="Renova no dia" hint="Dia do mês em que a cota começa de novo.">
        <select className="input narrow" value={s.quota.day} onChange={(e) => save({ quota: { ...s.quota, day: Number(e.target.value) } })} aria-label="Dia em que a cota renova">
          {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Limite de uso" hint={'Quando o Claude para no limite de uso, um minuto depois que ele renova o Atalaia manda "continue" na sessão. Dá para cancelar em cada sessão.'}>
        <label className="check plain">
          <input type="checkbox" checked={s.autoContinue} onChange={(e) => save({ autoContinue: e.target.checked })} />
          Continuar sozinho quando renovar
        </label>
      </Row>
    </>
  );
}

function Notices({ s, save, permission, askPermission }: Props & { permission: NotifyPermission; askPermission: () => void }) {
  const kinds: [keyof Settings['notices'], string][] = [
    ['waiting', 'Quando uma sessão espera você (pergunta ou permissão)'],
    ['turn', 'Quando um agente termina de responder'],
    ['done', 'Quando uma sessão termina ou para'],
    ['failed', 'Quando uma sessão falha'],
    ['pull', 'Quando um pull request é aprovado, pedem mudanças ou o CI falha'],
  ];
  return (
    <>
      <Row label="Avisar">
        <div className="set-list">
          {kinds.map(([k, label]) => (
            <label key={k} className="check plain">
              <input type="checkbox" checked={s.notices[k]} onChange={(e) => save({ notices: { ...s.notices, [k]: e.target.checked } })} />
              {label}
            </label>
          ))}
        </div>
      </Row>
      <Row label="Som" hint="O som do Atalaia, tocado neste Mac.">
        <label className="check plain">
          <input type="checkbox" checked={s.sound} onChange={(e) => save({ sound: e.target.checked })} />
          Tocar som com os avisos
        </label>
      </Row>
      {!IN_APP && permission !== 'granted' && permission !== 'unsupported' && (
        <Row label="Navegador" hint="Sem permissão, os avisos aparecem pelo macOS.">
          <button className="btn" onClick={askPermission} disabled={permission === 'denied'}>
            {permission === 'denied' ? 'Bloqueado nas configurações do navegador' : 'Permitir avisos neste navegador'}
          </button>
        </Row>
      )}
    </>
  );
}

function Mac({ s, save }: Props) {
  return (
    <>
      <EditorRow s={s} save={save} />
      <Row label="Manter acordado" hint="Enquanto o Atalaia roda, o Mac não dorme por inatividade (caffeinate). A tela ainda apaga.">
        <label className="check plain">
          <input type="checkbox" checked={s.keepAwake} onChange={(e) => save({ keepAwake: e.target.checked })} />
          Não deixar o Mac dormir
        </label>
      </Row>
    </>
  );
}

/** Which code editor "Editor" opens: one of those installed in Aplicativos. */
function EditorRow({ s, save }: Props) {
  const [found, setFound] = useState<EditorsResponse | null>(null);
  useEffect(() => {
    api.editors().then(setFound, () => setFound({ editors: [], current: null }));
  }, [s.editor]);
  const hint = 'O botão Editor, na sessão, abre a pasta dela nele; no diff, o arquivo na linha.';
  if (!found) return <Row label="Editor de código" hint={hint}><span className="muted">Procurando…</span></Row>;
  if (!found.editors.length) {
    return (
      <Row label="Editor de código" hint={hint}>
        <span className="muted">Nenhum encontrado em Aplicativos (VS Code, Cursor, Zed, Sublime Text…).</span>
      </Row>
    );
  }
  const chosen = found.editors.some((e) => e.app === s.editor) ? s.editor : '';
  return (
    <Row label="Editor de código" hint={hint}>
      <select className="input" value={chosen} onChange={(e) => save({ editor: e.target.value })}>
        <option value="">Automático ({found.editors[0]!.name})</option>
        {found.editors.map((e) => (
          <option key={e.app} value={e.app}>
            {e.name}
          </option>
        ))}
      </select>
    </Row>
  );
}

function Keys({ s, save }: Props) {
  const [recording, setRec] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    if (!recording) return;
    setRecording(true);
    const onKey = (e: KeyboardEvent) => {
      if (['Meta', 'Alt', 'Control', 'Shift'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') return setRec(null);
      const def = KEY_DEFS.find((d) => d.id === recording)!;
      if (e.key === 'Backspace' || e.key === 'Delete') {
        save({ keys: { ...s.keys, [def.id]: '' } });
        setNote(null);
        return setRec(null);
      }
      const combo = comboOf(e);
      if (!e.metaKey && !e.altKey && !e.ctrlKey) {
        setNote({ id: def.id, text: 'Use ⌘, ⌥ ou ⌃ junto, senão a tecla deixa de chegar ao terminal.' });
        return;
      }
      const taken = KEY_DEFS.find((d) => d.id !== def.id && comboFor(d, s.keys) === combo);
      if (taken) {
        setNote({ id: def.id, text: `${comboLabel(combo)} já é de “${taken.label}”.` });
        return;
      }
      save({ keys: { ...s.keys, [def.id]: combo } });
      setNote(!IN_APP && browserTakes(combo) ? { id: def.id, text: `No navegador o ${comboLabel(combo)} é do próprio navegador: esse atalho vai funcionar só no app.` } : null);
      setRec(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      setRecording(false);
    };
  }, [recording, s.keys, save]);
  const changed = Object.keys(s.keys).length > 0;
  return (
    <>
      <p className="set-intro muted">
        Clique num atalho e aperte a nova combinação. <kbd>Esc</kbd> cancela, <kbd>⌫</kbd> deixa sem atalho.
        {IN_APP ? ' Os menus do app mostram os seus atalhos.' : ' Aqui no navegador os padrões usam ⌥; no app, ⌘.'}
      </p>
      <div className="key-list">
        {keyDefsHere().map((d) => {
          const combo = comboFor(d, s.keys);
          const mine = s.keys[d.id] !== undefined;
          return (
            <div key={d.id} className="key-row">
              <span className="key-label">{d.label}</span>
              <button className={'key-button' + (recording === d.id ? ' recording' : '')} onClick={() => setRec(recording === d.id ? null : d.id)} aria-label={`Mudar atalho: ${d.label}`}>
                {recording === d.id ? 'Aperte o atalho…' : combo ? <kbd>{comboLabel(combo)}</kbd> : <span className="muted">Nenhum</span>}
              </button>
              <button
                className="btn quiet small"
                style={{ visibility: mine ? 'visible' : 'hidden' }}
                onClick={() => {
                  const { [d.id]: _, ...rest } = s.keys;
                  save({ keys: rest });
                  setNote(null);
                }}
              >
                Padrão
              </button>
              {note?.id === d.id && <span className="key-note">{note.text}</span>}
            </div>
          );
        })}
      </div>
      {changed && (
        <button className="btn quiet" onClick={() => save({ keys: {} })}>
          Voltar todos ao padrão
        </button>
      )}
    </>
  );
}
