import { useEffect, useState } from "react";
import { mockStore } from "../mock/store";

/**
 * Returns the mock store's monotonic version, re-rendering on every change.
 * Pass as a polling-hook dep to make the UI reflect mock-store mutations
 * instantly (between polls).
 */
export function useMockVersion(): number {
  const [v, setV] = useState(() => mockStore.version());
  useEffect(() => mockStore.subscribe(() => setV(mockStore.version())), []);
  return v;
}
