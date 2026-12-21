import { useEffect, useRef, useState } from 'react';
import type { EditorsResponse, Settings } from '../../shared/src/protocol.ts';
import { api, type NotifyPermission } from './api.ts';
import { browserTakes, comboFor, comboLabel, comboOf, IN_APP, KEY_DEFS, keyDefsHere, setRecording } from './keys.ts';
import { useSettings } from './prefs.ts';
import { PromptsSettings } from './Prompts.tsx';
import { LANGS, m, num, parseNum } from '../../shared/src/i18n/index.ts';

export type Section = 'look' | 'terminal' | 'notices' | 'mac' | 'plan' | 'prompts' | 'keys';
const SECTIONS: Section[] = ['look', 'terminal', 'notices', 'mac', 'plan', 'prompts', 'keys'];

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
          <h2 id="settings-title">{m.settings.title}</h2>
          <button className="btn quiet small" onClick={onClose} aria-label={m.common.close}>✕</button>
        </div>
        <div className="settings-body">
          <ul className="settings-nav" role="tablist">
            {SECTIONS.map((id) => (
              <li key={id}>
                <button role="tab" aria-selected={section === id} className={'nav-item' + (section === id ? ' active' : '')} onClick={() => setSection(id)}>
                  {m.settings.sections[id]}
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
  const themes: Settings['theme'][] = ['dark', 'light', 'system'];
  const languages: [Settings['language'], string][] = [['system', m.settings.languageSystem], ...LANGS];
  return (
    <>
      <Row label={m.settings.theme} hint={m.settings.themeHint}>
        <div className="chips" role="radiogroup" aria-label={m.settings.theme}>
          {themes.map((id) => (
            <button key={id} role="radio" aria-checked={s.theme === id} className={'chip' + (s.theme === id ? ' on' : '')} onClick={() => save({ theme: id })}>
              {m.settings.themes[id]}
            </button>
          ))}
        </div>
      </Row>
      <Row label={m.settings.language} hint={m.settings.languageHint}>
        <select className="input" value={s.language} onChange={(e) => save({ language: e.target.value as Settings['language'] })} aria-label={m.settings.language}>
          {languages.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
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
      <Row label={m.settings.font}>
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
          <option value="">{m.settings.fontOther}</option>
        </select>
        {other && (
          <input
            className="input"
            placeholder={m.settings.fontPlaceholder}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onBlur={() => custom.trim() && save({ fontFamily: `"${custom.trim().replace(/"/g, '')}", "SF Mono", Menlo, monospace` })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        )}
      </Row>
      <Row label={m.settings.size}>
        <div className="stepper">
          <button className="btn small" aria-label={m.settings.smaller} disabled={s.fontSize <= 9} onClick={() => save({ fontSize: s.fontSize - 1 })}>−</button>
          <span className="stepper-value">{s.fontSize} pt</span>
          <button className="btn small" aria-label={m.settings.bigger} disabled={s.fontSize >= 28} onClick={() => save({ fontSize: s.fontSize + 1 })}>+</button>
        </div>
      </Row>
      <Row label={m.settings.lineHeight}>
        <select className="input narrow" value={String(s.lineHeight)} onChange={(e) => save({ lineHeight: Number(e.target.value) })}>
          {[1, 1.1, 1.2, 1.3, 1.4, 1.5].map((v) => (
            <option key={v} value={String(v)}>{num(v, { minimumFractionDigits: 1 })}</option>
          ))}
        </select>
      </Row>
      <Row label={m.settings.scrollback} hint={m.settings.scrollbackHint}>
        <select className="input narrow" value={String(s.scrollback)} onChange={(e) => save({ scrollback: Number(e.target.value) })}>
          {[1000, 5000, 10000, 50000].map((v) => (
            <option key={v} value={String(v)}>{m.settings.lines(num(v))}</option>
          ))}
        </select>
      </Row>
      <Row label={m.settings.cursor}>
        <label className="check plain">
          <input type="checkbox" checked={s.cursorBlink} onChange={(e) => save({ cursorBlink: e.target.checked })} />
          {m.settings.blinking}
        </label>
      </Row>
      <div className="term-sample" style={{ fontFamily: s.fontFamily, fontSize: s.fontSize, lineHeight: s.lineHeight }}>
        <span className="muted">{m.settings.sampleFolder}</span> <span className="sample-branch">main</span>
        <br />❯ npm test
        <br />
        <span className="sample-ok">✓</span> {m.settings.samplePassed}
      </div>
    </>
  );
}

function Plan({ s, save }: Props) {
  const shown = (usd: number | null) => (usd === null ? '' : num(usd, { useGrouping: false, maximumFractionDigits: 2 }));
  const [text, setText] = useState(shown(s.quota.usd));
  useEffect(() => setText(shown(s.quota.usd)), [s.quota.usd]);
  const commit = () => {
    const usd = text.trim() === '' ? null : parseNum(text);
    if (usd !== null && !(usd > 0)) return setText(shown(s.quota.usd));
    if (usd !== s.quota.usd) save({ quota: { ...s.quota, usd } });
  };
  return (
    <>
      <p className="set-intro muted">{m.settings.planIntro}</p>
      <Row label={m.settings.quota} hint={m.settings.quotaHint}>
        <label className="quota-field">
          <span>US$</span>
          <input
            type="text"
            className="input"
            inputMode="decimal"
            placeholder={m.settings.quotaNone}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
            aria-label={m.settings.quotaLabel}
          />
        </label>
      </Row>
      <Row label={m.settings.renewsOn} hint={m.settings.renewsOnHint}>
        <select className="input narrow" value={s.quota.day} onChange={(e) => save({ quota: { ...s.quota, day: Number(e.target.value) } })} aria-label={m.settings.renewsOnLabel}>
          {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </Row>
      <Row label={m.settings.usageLimit} hint={m.settings.usageLimitHint}>
        <label className="check plain">
          <input type="checkbox" checked={s.autoContinue} onChange={(e) => save({ autoContinue: e.target.checked })} />
          {m.settings.autoContinue}
        </label>
      </Row>
    </>
  );
}

function Notices({ s, save, permission, askPermission }: Props & { permission: NotifyPermission; askPermission: () => void }) {
  const kinds: (keyof Settings['notices'])[] = ['waiting', 'turn', 'done', 'failed', 'pull'];
  return (
    <>
      <Row label={m.settings.notify}>
        <div className="set-list">
          {kinds.map((k) => (
            <label key={k} className="check plain">
              <input type="checkbox" checked={s.notices[k]} onChange={(e) => save({ notices: { ...s.notices, [k]: e.target.checked } })} />
              {m.settings.noticeKinds[k]}
            </label>
          ))}
        </div>
      </Row>
      <Row label={m.settings.sound} hint={m.settings.soundHint}>
        <label className="check plain">
          <input type="checkbox" checked={s.sound} onChange={(e) => save({ sound: e.target.checked })} />
          {m.settings.playSound}
        </label>
      </Row>
      {!IN_APP && permission !== 'granted' && permission !== 'unsupported' && (
        <Row label={m.settings.browser} hint={m.settings.browserHint}>
          <button className="btn" onClick={askPermission} disabled={permission === 'denied'}>
            {permission === 'denied' ? m.settings.browserBlocked : m.settings.browserAllow}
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
      <Row label={m.settings.keepAwake} hint={m.settings.keepAwakeHint}>
        <label className="check plain">
          <input type="checkbox" checked={s.keepAwake} onChange={(e) => save({ keepAwake: e.target.checked })} />
          {m.settings.keepAwakeCheck}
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
  const hint = m.settings.editorHint;
  if (!found) return <Row label={m.settings.editor} hint={hint}><span className="muted">{m.settings.editorSearching}</span></Row>;
  if (!found.editors.length) {
    return (
      <Row label={m.settings.editor} hint={hint}>
        <span className="muted">{m.settings.editorNone}</span>
      </Row>
    );
  }
  const chosen = found.editors.some((e) => e.app === s.editor) ? s.editor : '';
  return (
    <Row label={m.settings.editor} hint={hint}>
      <select className="input" value={chosen} onChange={(e) => save({ editor: e.target.value })}>
        <option value="">{m.settings.editorAuto(found.editors[0]!.name)}</option>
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
        setNote({ id: def.id, text: m.settings.keyNeedsModifier });
        return;
      }
      const taken = KEY_DEFS.find((d) => d.id !== def.id && comboFor(d, s.keys) === combo);
      if (taken) {
        setNote({ id: def.id, text: m.settings.keyTaken(comboLabel(combo), taken.label) });
        return;
      }
      save({ keys: { ...s.keys, [def.id]: combo } });
      setNote(!IN_APP && browserTakes(combo) ? { id: def.id, text: m.settings.keyBrowserTakes(comboLabel(combo)) } : null);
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
        {m.settings.keysIntro} <kbd>Esc</kbd> {m.settings.keysEsc}, <kbd>⌫</kbd> {m.settings.keysDel} {IN_APP ? m.settings.keysInApp : m.settings.keysInBrowser}
      </p>
      <div className="key-list">
        {keyDefsHere().map((d) => {
          const combo = comboFor(d, s.keys);
          const mine = s.keys[d.id] !== undefined;
          return (
            <div key={d.id} className="key-row">
              <span className="key-label">{d.label}</span>
              <button className={'key-button' + (recording === d.id ? ' recording' : '')} onClick={() => setRec(recording === d.id ? null : d.id)} aria-label={m.settings.changeKey(d.label)}>
                {recording === d.id ? m.settings.pressKey : combo ? <kbd>{comboLabel(combo)}</kbd> : <span className="muted">{m.common.none}</span>}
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
                {m.settings.keyDefault}
              </button>
              {note?.id === d.id && <span className="key-note">{note.text}</span>}
            </div>
          );
        })}
      </div>
      {changed && (
        <button className="btn quiet" onClick={() => save({ keys: {} })}>
          {m.settings.keysAllDefault}
        </button>
      )}
    </>
  );
}
