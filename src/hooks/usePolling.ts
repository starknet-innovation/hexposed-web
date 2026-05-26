import { useEffect, useState } from "react";

/**
 * Simple polling hook: refetch every `intervalMs` while mounted, expose latest
 * data + last error + a manual refresh. Cancel-safe via a mounted flag.
 */
export function usePolling<T>(fetcher: () => Promise<T>, intervalMs: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const run = async () => {
      try {
        const v = await fetcher();
        if (mounted) {
          setData(v);
          setErr(null);
        }
      } catch (e) {
        if (mounted) setErr(e instanceof Error ? e.message : String(e));
      } finally {
        if (mounted) timer = setTimeout(run, intervalMs);
      }
    };
    run();
    return () => {
      mounted = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, tick, ...deps]);

  return { data, err, refresh: () => setTick((t) => t + 1) };
}

/** Re-render driver: increments every `ms` to drive client-side score ticks. */
export function useNowTick(ms = 250): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
