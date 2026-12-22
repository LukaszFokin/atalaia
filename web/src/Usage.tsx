import { useEffect, useState } from 'react';
import type { PlanStatus, PlanWindow, SessionInfo, UsageReport, UsageRow } from '../../shared/src/protocol.ts';
import { api } from './api.ts';
import { usePlan } from './plan.ts';
import { lang, m, num } from '../../shared/src/i18n/index.ts';

/** "US$ 12,40" ("$12.40"); under a cent, "< US$ 0,01". */
export function money(usd: number): string {
  const two = (v: number) => m.usage.money(num(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  if (usd > 0 && usd < 0.005) return '< ' + two(0.01);
  return two(usd);
}

/** "3,2 mi tokens", "850 mil tokens" ("3.2M tokens", "850K tokens"). */
export function tokens(n: number): string {
  const v = (x: number) => num(x, { maximumFractionDigits: x < 10 ? 1 : 0 });
  if (n >= 1e9) return m.usage.tokensB(v(n / 1e9));
  if (n >= 1e6) return m.usage.tokensM(v(n / 1e6));
  if (n >= 1e3) return m.usage.tokensK(v(n / 1e3));
  return m.usage.tokens(n);
}

/** A session's use, for its header: cost, with tokens in the tooltip. */
export function UsageChip({ session }: { session: SessionInfo }) {
  if (!session.usage) return null;
  return (
    <span className="usage-chip" title={m.usage.chipTitle(tokens(session.usage.tokens), m.usage.apiNote)}>
      {money(session.usage.cost)}
    </span>
  );
}

/** How full Claude's context is in this session, for its header. */
export function ContextChip({ session }: { session: SessionInfo }) {
  const c = session.context;
  if (!c) return null;
  const pct = Math.round(c.percent);
  const detail = c.used !== null && c.size ? m.usage.ofSize(tokens(c.used), tokens(c.size).replace(' tokens', '')) : `${pct}%`;
  return (
    <span
      className={'usage-chip context-chip' + level(c.percent)}
      title={m.usage.contextTitle(detail)}
    >
      <span className="context-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, c.percent)}%` }} /></span>
      {m.usage.context(pct)}
    </span>
  );
}

/** Context as a bare bar, for a split pane's title: the number is in the tooltip. */
export function ContextMeter({ session }: { session: SessionInfo }) {
  const c = session.context;
  if (!c) return null;
  return (
    <span className={'context-chip bare' + level(c.percent)} title={m.usage.contextShort(Math.round(c.percent))}>
      <span className="context-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, c.percent)}%` }} /></span>
    </span>
  );
}

const level = (percent: number) => (percent >= 90 ? ' high' : percent >= 70 ? ' mid' : '');

/** "18:40", or "seg., 21/12, 09:00" when not today. */
function when(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date(now).toDateString()) return m.time.at(time);
  const day = d.toLocaleDateString(lang, { weekday: 'short', day: '2-digit', month: '2-digit' });
  return `${day}, ${time}`;
}

/** "2 h 10 min", "3 dias". */
function until(at: number, now = Date.now()): string {
  const min = Math.max(1, Math.round((at - now) / 60_000));
  if (min < 60) return m.time.min(min);
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? m.time.hMin(h, min % 60) : m.time.h(h);
  return m.time.days(Math.round(h / 24));
}

function ago(at: number, now = Date.now()): string {
  const min = Math.round((now - at) / 60_000);
  if (min < 1) return m.time.now;
  if (min < 60) return m.time.ago(m.time.min(min));
  if (min < 48 * 60) return m.time.ago(m.time.h(Math.round(min / 60)));
  return m.time.ago(m.time.days(Math.round(min / 1440)));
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
  if (plan.fiveHour) out.push([m.usage.brief5h, Math.round(plan.fiveHour.percent)]);
  if (plan.week) out.push([m.usage.briefWeek, Math.round(plan.week.percent)]);
  if (plan.spend) out.push([m.usage.briefSpend, Math.round(plan.spend.percent)]);
  else if (plan.quota) out.push([m.usage.briefQuota, Math.round((plan.quota.spent / plan.quota.usd) * 100)]);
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
  return w.resetsAt ? m.usage.renewsIn(when(w.resetsAt), until(w.resetsAt)) : m.usage.renewed;
}

function PlanPanel({ onSettings }: { onSettings: () => void }) {
  const plan = usePlan();
  if (!plan) return null;
  const { fiveHour, week, spend, quota } = plan;
  const any = fiveHour || week || spend || quota;
  return (
    <section className="plan">
      <div className="usage-chart-head">
        <span>{m.usage.plan}</span>
        {plan.at && (fiveHour || week || spend) && <span className="muted">{m.usage.reportedBy(ago(plan.at))}</span>}
      </div>
      {any ? (
        <div className="plan-meters">
          {fiveHour && <Meter label={m.usage.fiveHour} percent={fiveHour.percent} main={windowMain(fiveHour)} sub={m.usage.thisWindow(tokens(fiveHour.tokens))} />}
          {week && <Meter label={m.usage.week} percent={week.percent} main={windowMain(week)} sub={m.usage.thisWeek(tokens(week.tokens))} />}
          {spend && (
            <Meter
              label={`${m.usage.spendLimit}${spend.period && m.usage.period[spend.period] ? ' ' + m.usage.period[spend.period] : ''}`}
              percent={spend.percent}
              main={spend.usedUsd !== null && spend.limitUsd !== null ? m.usage.of(money(spend.usedUsd), money(spend.limitUsd)) : m.usage.setByCompany}
              sub={spend.resetsAt ? m.usage.renews(when(spend.resetsAt)) : undefined}
            />
          )}
          {quota && !spend && (
            <Meter
              label={m.usage.monthQuota}
              percent={(quota.spent / quota.usd) * 100}
              main={m.usage.estimated(money(quota.spent), money(quota.usd))}
              sub={m.usage.quotaSub(when(quota.renews), tokens(quota.tokens), new Date(quota.since).toLocaleDateString(lang, { day: '2-digit', month: '2-digit' }))}
            />
          )}
        </div>
      ) : (
        <p className="muted plan-empty">
          {m.usage.planEmpty}{' '}
          <button className="link-btn" onClick={onSettings}>
            {m.usage.planSettings}
          </button>
          .
        </p>
      )}
      {quota && !spend && any && <p className="muted small-note">{m.usage.quotaNote}</p>}
    </section>
  );
}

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
        <h1 className="no-shrink">{m.usage.title}</h1>
        <span className="muted usage-note">{m.usage.note}</span>
      </header>
      <div className="overview-body">
        {error && <p className="pulls-error">{error}</p>}
        {!report ? (
          !error && <p className="muted">{m.usage.reading}</p>
        ) : (
          <>
            {report.limit && (
              <p className="usage-limit">
                <strong>{m.usage.limit}</strong> {report.limit.text} <span className="muted">({new Date(report.limit.at).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' })})</span>
              </p>
            )}
            <PlanPanel onSettings={onSettings} />
            <div className="usage-tiles">
              {(
                [
                  [m.usage.today, report.totals.today],
                  [m.usage.last7, report.totals.week],
                  [m.usage.last30, report.totals.month],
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
              {m.usage.apiNote}
              {report.unpricedTokens > 0 && m.usage.unpriced(tokens(report.unpricedTokens))}
            </p>
            <div className="usage-tables">
              <Ranked title={m.usage.bySession} rows={report.sessions} empty={m.usage.bySessionEmpty} onPick={onOpen} />
              <Ranked title={m.usage.byProject} rows={report.workspaces} empty={m.usage.nothingYet} />
              <Ranked title={m.usage.byModel} rows={report.models} empty={m.usage.nothingYet} />
              <Ranked title={m.usage.outside} rows={report.outside} empty={m.usage.outsideEmpty} />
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
    const [y, mo, d] = key.split('-').map(Number);
    return y ? new Date(y, mo! - 1, d).toLocaleDateString(lang, { day: '2-digit', month: '2-digit' }) : '';
  };
  const h = hover !== null ? days[hover] : null;
  return (
    <figure className="usage-chart" aria-label={m.usage.chart}>
      <figcaption className="usage-chart-head">
        <span>{m.usage.perDay}</span>
        <span className="muted">{h ? `${label(h.key)}: ${money(h.cost)} · ${tokens(h.tokens)}` : m.usage.max(money(max))}</span>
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
        <span>{m.usage.today}</span>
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
