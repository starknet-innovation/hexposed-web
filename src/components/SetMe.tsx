import { useState } from "react";
import { defaultMe } from "../lib/api";
import type { Me } from "../lib/api";

interface Props {
  initial: Me;
  onSave: (m: Me) => void;
  onCancel: () => void;
}

export function SetMe({ initial, onSave, onCancel }: Props) {
  const [pid, setPid] = useState(initial.player_id);
  const [addr, setAddr] = useState(initial.address);
  const [err, setErr] = useState<string | null>(null);

  const submit = () => {
    if (!pid.startsWith("0x") || !addr.startsWith("0x")) {
      setErr("Both must be 0x-prefixed hex.");
      return;
    }
    onSave({ player_id: pid.trim().toLowerCase(), address: addr.trim().toLowerCase() });
  };

  return (
    <div className="fixed inset-0 bg-bg/80 flex items-center justify-center z-50">
      <div className="bg-panel border border-edge rounded-lg p-6 w-full max-w-lg">
        <h3 className="text-ink text-sm uppercase tracking-widest mb-4">Set your identity</h3>
        <p className="text-muted text-xs mb-4">
          The frontend needs your <code>player_id</code> and your real address.
          For the live mainnet demo these are pre-filled.
        </p>

        <label className="block text-xs text-muted uppercase tracking-widest mb-1">
          player_id
        </label>
        <input
          value={pid}
          onChange={(e) => setPid(e.target.value)}
          spellCheck={false}
          className="w-full mb-4 px-3 py-2 bg-bg border border-edge rounded font-mono text-sm text-ink focus:outline-none focus:border-accent"
        />

        <label className="block text-xs text-muted uppercase tracking-widest mb-1">
          address
        </label>
        <input
          value={addr}
          onChange={(e) => setAddr(e.target.value)}
          spellCheck={false}
          className="w-full mb-2 px-3 py-2 bg-bg border border-edge rounded font-mono text-sm text-ink focus:outline-none focus:border-accent"
        />

        <button
          onClick={() => {
            setPid(defaultMe.player_id);
            setAddr(defaultMe.address);
          }}
          className="text-xs text-muted hover:text-ink underline underline-offset-2"
        >
          use mainnet demo defaults
        </button>

        {err && <div className="mt-3 text-danger text-xs">{err}</div>}

        <div className="mt-6 flex gap-3 justify-end">
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm text-muted hover:text-ink"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            className="px-4 py-2 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded text-sm uppercase tracking-widest"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
