// Where you stand against your plan, as the daemon last said (on connect and whenever it changes).
import { useSyncExternalStore } from 'react';
import type { PlanStatus } from '../../shared/src/protocol.ts';

let current: PlanStatus | null = null;
const subs = new Set<() => void>();

export function setPlan(p: PlanStatus): void {
  current = p;
  for (const f of subs) f();
}

export function usePlan(): PlanStatus | null {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => current,
  );
}
