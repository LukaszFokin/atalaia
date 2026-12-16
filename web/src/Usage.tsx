import { useEffect, useState } from 'react';
import type { SessionInfo, UsageReport, UsageRow } from '../../shared/src/protocol.ts';
import { api } from './api.ts';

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

const API_NOTE = 'Estimado pelo preço da API da Anthropic. No plano do Claude você não paga por token: serve para ver o tamanho do trabalho.';

/** A session's use, for its header: cost, with tokens in the tooltip. */
export function UsageChip({ session }: { session: SessionInfo }) {
  if (!session.usage) return null;
  return (
    <span className="usage-chip" title={`${tokens(session.usage.tokens)} nas conversas do Claude desta sessão. ${API_NOTE}`}>
      {money(session.usage.cost)}
    </span>
  );
}

export function UsageView({ onOpen }: { onOpen: (id: string) => void }) {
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
              <Ranked title="Por workspace" rows={report.workspaces} empty="Nada ainda." />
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
