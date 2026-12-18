// Small marks for the AI agents a session runs, so a list of sessions reads at a glance.
// Simple line drawings in each product's color, on the same 16×16 grid as Icons.tsx.

const rays = (n: number, inner: number, outer: (i: number) => number) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const o = outer(i);
    return `M${(8 + Math.cos(a) * inner).toFixed(2)} ${(8 + Math.sin(a) * inner).toFixed(2)}L${(8 + Math.cos(a) * o).toFixed(2)} ${(8 + Math.sin(a) * o).toFixed(2)}`;
  }).join('');

const LOGOS: Record<string, { color: string; body: React.ReactNode }> = {
  // A burst of uneven rays.
  claude: { color: '#d97757', body: <path d={rays(10, 1.2, (i) => (i % 3 === 0 ? 7 : i % 2 ? 5.6 : 6.4))} strokeWidth="1.7" /> },
  // Three loops turned around a center, like a knot.
  codex: {
    color: 'currentColor',
    body: (
      <>
        {[0, 60, 120].map((r) => (
          <ellipse key={r} cx="8" cy="8" rx="6" ry="2.9" transform={`rotate(${r} 8 8)`} />
        ))}
      </>
    ),
  },
  // An arch, the shape of the Antigravity mark.
  agy: { color: '#4f86f0', body: <path d="M2.5 13.5C3.6 8 5.6 2.5 8 2.5s4.4 5.5 5.5 11M5.4 10.5h5.2" strokeWidth="1.9" /> },
  // The four-point spark.
  gemini: { color: '#6b8cf0', body: <path d="M8 1.5C8.6 5.4 10.6 7.4 14.5 8 10.6 8.6 8.6 10.6 8 14.5 7.4 10.6 5.4 8.6 1.5 8 5.4 7.4 7.4 5.4 8 1.5z" fill="currentColor" /> },
};

export const hasLogo = (agent: string | null | undefined): boolean => !!agent && agent in LOGOS;

export function AgentLogo({ agent, size = 14 }: { agent: string; size?: number }) {
  const logo = LOGOS[agent];
  if (!logo) return null;
  return (
    <svg className="agent-logo" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" style={{ color: logo.color }} aria-hidden="true">
      {logo.body}
    </svg>
  );
}
