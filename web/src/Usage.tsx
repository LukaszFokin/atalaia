import { useEffect, useState } from 'react';
import type { PlanStatus, PlanWindow, SessionInfo, UsageReport, UsageRow } from '../../shared/src/protocol.ts';
import { api } from './api.ts';
import { usePlan } from './plan.ts';

/** "US$ 12,40"; under a cent, "< US$ 0,01". */
export function money(usd: number): string {
  if (usd > 0 && usd < 0.005) return '< US$ 0,01';
  return 'US$ ' + usd.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "3,2 mi tokens", "850 mil tokens". */
export function tokens(n: number): string {
  const t = (v: number, unit: string) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${unit}`;
  if (n >= 1e9) return t(n / 1e9, 'bi tokens');
  if (n >= 1e6) return t(n / 1e6, 'mi tokens');
  if (n >= 1e3) return t(n / 1e3, 'mil tokens');
  return `${n} tokens`;
}

const API_NOTE = 'Estimado pelo preço da API da Anthropic: serve para ver o tamanho do trabalho, não é a sua fatura.';

/** A session's use, for its header: cost, with tokens in the tooltip. */
export function UsageChip({ session }: { session: SessionInfo }) {
  if (!session.usage) return null;
  return (
    <span className="usage-chip" title={`${tokens(session.usage.tokens)} nas conversas do Claude desta sessão. ${API_NOTE}`}>
      {money(session.usage.cost)}
    </span>
  );
}

/** How full Claude's context is in this session, for its header. */
export function ContextChip({ session }: { session: SessionInfo }) {
  const c = session.context;
  if (!c) return null;
  const pct = Math.round(c.percent);
  const detail = c.used !== null && c.size ? `${tokens(c.used)} de ${tokens(c.size).replace(' tokens', '')}` : `${pct}%`;
  return (
    <span
      className={'usage-chip context-chip' + level(c.percent)}
      title={`Contexto do Claude: ${detail}. Perto do fim, o Claude resume a conversa para continuar (/compact).`}
    >
      <span className="context-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, c.percent)}%` }} /></span>
      contexto {pct}%
    </span>
  );
}

/** Context as a bare bar, for a split pane's title: the number is in the tooltip. */
export function ContextMeter({ session }: { session: SessionInfo }) {
  const c = session.context;
  if (!c) return null;
  return (
    <span className={'context-chip bare' + level(c.percent)} title={`Contexto do Claude: ${Math.round(c.percent)}%`}>
      <span className="context-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, c.percent)}%` }} /></span>
    </span>
  );
}

const level = (percent: number) => (percent >= 90 ? ' high' : percent >= 70 ? ' mid' : '');

/** "18:40", or "seg., 21/12, 09:00" when not today. */
function when(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date(now).toDateString()) return `às ${time}`;
  const day = d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  return `${day}, ${time}`;
}

/** "2 h 10 min", "3 dias". */
function until(at: number, now = Date.now()): string {
  const min = Math.max(1, Math.round((at - now) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  return `${Math.round(h / 24)} dias`;
}

function ago(at: number, now = Date.now()): string {
  const min = Math.round((now - at) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (min < 48 * 60) return `há ${Math.round(min / 60)} h`;
  return `há ${Math.round(min / 1440)} dias`;
}

/** The plan in one line, for the sidebar: "5 h 42% · semana 61%", or the month's quota. */
export function PlanBrief() {
  const plan = usePlan();
  const parts = briefParts(plan);
  if (!parts.length) return null;
  return (
    <span className="plan-brief" aria-label={parts.map(([l, p]) => `${l} ${p}%`).join(', ')}>
      {parts.map(([label, pct]) => (
        <span key={label} className={level(pct).trim() || undefined}>
          {label} {pct}%
        </span>
      ))}
    </span>
  );
}

function briefParts(plan: PlanStatus | null): [string, number][] {
  if (!plan) return [];
  const out: [string, number][] = [];
  if (plan.fiveHour) out.push(['5 h', Math.round(plan.fiveHour.percent)]);
  if (plan.week) out.push(['sem.', Math.round(plan.week.percent)]);
  if (plan.spend) out.push(['gasto', Math.round(plan.spend.percent)]);
  else if (plan.quota) out.push(['cota', Math.round((plan.quota.spent / plan.quota.usd) * 100)]);
  return out;
}

function Meter({ label, percent, main, sub }: { label: string; percent: number; main: string; sub?: string }) {
  return (
    <div className={'plan-meter' + level(percent)}>
      <div className="plan-meter-head">
        <span className="usage-tile-label">{label}</span>
        <span className="plan-meter-pct">{Math.round(percent)}%</span>
      </div>
      <div className="plan-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-label={label}>
        <span style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      <span className="plan-meter-main">{main}</span>
      {sub && <span className="muted">{sub}</span>}
    </div>
  );
}

function windowMain(w: PlanWindow): string {
  return w.resetsAt ? `Renova ${when(w.resetsAt)} (em ${until(w.resetsAt)})` : 'Renovou. O valor novo chega na próxima resposta do Claude.';
}

function PlanPanel({ onSettings }: { onSettings: () => void }) {
  const plan = usePlan();
  if (!plan) return null;
  const { fiveHour, week, spend, quota } = plan;
  const any = fiveHour || week || spend || quota;
  return (
    <section className="plan">
      <div className="usage-chart-head">
        <span>Plano</span>
        {plan.at && (fiveHour || week || spend) && <span className="muted">Informado pelo Claude {ago(plan.at)}</span>}
      </div>
      {any ? (
        <div className="plan-meters">
          {fiveHour && <Meter label="Janela de 5 horas" percent={fiveHour.percent} main={windowMain(fiveHour)} sub={`Nesta janela: ${tokens(fiveHour.tokens)}`} />}
          {week && <Meter label="Semana" percent={week.percent} main={windowMain(week)} sub={`Nesta semana: ${tokens(week.tokens)}`} />}
          {spend && (
            <Meter
              label={`Limite de gasto${spend.period ? ' ' + PERIOD[spend.period] : ''}`}
              percent={spend.percent}
              main={spend.usedUsd !== null && spend.limitUsd !== null ? `${money(spend.usedUsd)} de ${money(spend.limitUsd)}` : 'Definido pela sua empresa'}
              sub={spend.resetsAt ? `Renova ${when(spend.resetsAt)}` : undefined}
            />
          )}
          {quota && !spend && (
            <Meter
              label="Cota do mês"
              percent={(quota.spent / quota.usd) * 100}
              main={`${money(quota.spent)} de ${money(quota.usd)} (estimado)`}
              sub={`Renova ${when(quota.renews)} · ${tokens(quota.tokens)} desde ${new Date(quota.since).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`}
            />
          )}
        </div>
      ) : (
        <p className="muted plan-empty">
          Nos planos Pro e Max, os limites de 5 horas e da semana aparecem aqui depois que o Claude responde numa sessão aberta pelo Atalaia. No Enterprise, o Claude não informa a cota: diga qual é em{' '}
          <button className="link-btn" onClick={onSettings}>
            Configurações › Plano
          </button>
          .
        </p>
      )}
      {quota && !spend && any && <p className="muted small-note">A cota é contada pelo preço da API, com as conversas deste Mac. O valor oficial é o do painel da sua empresa.</p>}
    </section>
  );
}

const PERIOD: Record<string, string> = { daily: 'do dia', weekly: 'da semana', monthly: 'do mês' };

export function UsageView({ onOpen, onSettings }: { onOpen: (id: string) => void; onSettings: () => void }) {
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let stop = false;
    const load = () =>
      api.usage().then(
        (r) => !stop && (setReport(r), setError('')),
        (err: Error) => !stop && setError(err.message),
      );
    void load();
    const t = window.setInterval(load, 30_000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, []);
  return (
    <div className="overview usage-view">
      <header className="toolbar">
        <h1 className="no-shrink">Uso</h1>
        <span className="muted usage-note">Últimos 30 dias, pelas conversas do Claude Code neste Mac.</span>
      </header>
      <div className="overview-body">
        {error && <p className="pulls-error">{error}</p>}
        {!report ? (
          !error && <p className="muted">Lendo as conversas…</p>
        ) : (
          <>
            {report.limit && (
              <p className="usage-limit">
                <strong>Limite de uso</strong> {report.limit.text} <span className="muted">({new Date(report.limit.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })})</span>
              </p>
            )}
            <PlanPanel onSettings={onSettings} />
            <div className="usage-tiles">
              {(
                [
                  ['Hoje', report.totals.today],
                  ['Últimos 7 dias', report.totals.week],
                  ['Últimos 30 dias', report.totals.month],
                ] as const
              ).map(([label, t]) => (
                <div key={label} className="usage-tile">
                  <span className="usage-tile-label">{label}</span>
                  <span className="usage-tile-value">{money(t.cost)}</span>
                  <span className="muted">{tokens(t.tokens)}</span>
                </div>
              ))}
            </div>
            <DayChart days={report.days} />
            <p className="muted small-note usage-api-note">
              {API_NOTE}
              {report.unpricedTokens > 0 && ` ${tokens(report.unpricedTokens)} de modelos sem preço conhecido ficaram fora do valor.`}
            </p>
            <div className="usage-tables">
              <Ranked title="Por sessão" rows={report.sessions} empty="Nenhuma sessão do Atalaia usou o Claude nestes dias." onPick={onOpen} />
              <Ranked title="Por projeto" rows={report.workspaces} empty="Nada ainda." />
              <Ranked title="Por modelo" rows={report.models} empty="Nada ainda." />
              <Ranked title="Fora do Atalaia, por pasta" rows={report.outside} empty="Todas as conversas foram em sessões do Atalaia." />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function DayChart({ days }: { days: UsageRow[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...days.map((d) => d.cost), 0.01);
  const label = (key: string) => {
    const [, m, d] = key.split('-');
    return `${d}/${m}`;
  };
  const h = hover !== null ? days[hover] : null;
  return (
    <figure className="usage-chart" aria-label="Custo estimado por dia nos últimos 30 dias">
      <figcaption className="usage-chart-head">
        <span>Por dia</span>
        <span className="muted">{h ? `${label(h.key)}: ${money(h.cost)} · ${tokens(h.tokens)}` : `máximo ${money(max)}`}</span>
      </figcaption>
      <div className="usage-bars" onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => (
          <div key={d.key} className={'usage-bar-slot' + (hover === i ? ' on' : '')} onMouseEnter={() => setHover(i)} title={`${label(d.key)}: ${money(d.cost)} · ${tokens(d.tokens)}`}>
            <div className="usage-bar" style={{ height: d.cost ? `max(2px, ${(d.cost / max) * 100}%)` : 0 }} />
          </div>
        ))}
      </div>
      <div className="usage-axis">
        <span>{label(days[0]?.key ?? '')}</span>
        <span>{label(days[Math.floor(days.length / 2)]?.key ?? '')}</span>
        <span>Hoje</span>
      </div>
    </figure>
  );
}

function Ranked({ title, rows, empty, onPick }: { title: string; rows: UsageRow[]; empty: string; onPick?: (key: string) => void }) {
  const max = Math.max(...rows.map((r) => r.cost), 0.0001);
  return (
    <section className="usage-ranked">
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <table className="usage-table">
          <tbody>
            {rows.slice(0, 12).map((r) => (
              <tr key={r.key} className={onPick ? 'pick' : ''} onClick={onPick ? () => onPick(r.key) : undefined}>
                <td className="usage-name">
                  <span className="usage-label" title={r.label}>{r.label}</span>
                  <span className="usage-inline" style={{ width: `${(r.cost / max) * 100}%` }} />
                </td>
                <td className="num muted">{tokens(r.tokens)}</td>
                <td className="num">{money(r.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
