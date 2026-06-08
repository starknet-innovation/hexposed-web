// Local proving companion (`dinner`) client.
//
// dinner (../../dinner) runs a small HTTP server on the player's own machine
// (default http://127.0.0.1:9909) that proves an already-signed Starknet tx
// **locally** — so a player's proof is generated on their laptop and the proof
// is the only thing that leaves it. It holds no key and never signs.
//
// Hexposed uses it for the "prove on my laptop" join path: the backend prepares
// a signed, virtual Tx A (`POST /v1/join/prepare`), the browser hands that to
// dinner here, then posts the resulting proof back to `POST /v1/join/submit`.
//
// The browser talks to dinner directly. An https page calling http://127.0.0.1
// is allowed — localhost is treated as a potentially-trustworthy origin, so the
// usual mixed-content block doesn't apply.

const DEFAULT_DINNER_URL =
  (import.meta.env.VITE_DINNER_URL as string | undefined) ?? "http://127.0.0.1:9909";

/** dinner's `/health` (non-secret) — enough to tell it's up and can prove. */
interface DinnerHealth {
  service?: string;
  version?: string;
  prover?: string;
  prover_ready?: boolean;
}

/**
 * Probe for a reachable dinner. Returns its base URL when one answers `/health`
 * as the dinner service, else `null`. Times out fast so a missing companion
 * doesn't stall the UI. A `prover` of `"mock"` is reported via `ready` so the
 * caller can warn (a mock proof won't verify on-chain).
 */
export async function detectDinner(
  baseUrl: string = DEFAULT_DINNER_URL,
): Promise<{ baseUrl: string; version?: string; prover?: string; ready: boolean } | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    const r = await fetch(`${baseUrl}/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!r.ok) return null;
    const h = (await r.json()) as DinnerHealth;
    if (h.service !== "dinner") return null;
    return {
      baseUrl,
      version: h.version,
      prover: h.prover,
      ready: h.prover_ready ?? false,
    };
  } catch {
    return null; // not installed / not running / blocked — caller falls back.
  }
}

/** A proof produced locally — the shape `POST /v1/join/submit` expects. */
export interface LocalProof {
  proof: string;
  proof_facts: string[];
}

/** dinner's `GET /v1/prove/jobs/:id` shape (the bits we use). */
interface DinnerJob {
  status: "queued" | "proving" | "succeeded" | "failed" | string;
  result?: { proof?: string; proof_facts?: unknown; l2_to_l1_messages?: unknown };
  error?: string;
}

/** proof_facts may come back as an array of hex strings or a JSON-encoded
 * string of one — normalise to `string[]`. */
function normaliseFacts(facts: unknown): string[] {
  if (Array.isArray(facts)) return facts.map(String);
  if (typeof facts === "string") {
    try {
      const parsed = JSON.parse(facts);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      /* fall through */
    }
  }
  throw new Error("dinner returned unexpected proof_facts shape");
}

/** Safety cap on a local prove before giving up. Proving is typically seconds
 * (often faster than a remote prover); this is just a generous upper bound for
 * a stuck job, not an expected duration. */
const PROVE_TIMEOUT_MS = 15 * 60_000;
const POLL_MS = 3_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Prove a signed Tx A locally via dinner: enqueue, then poll to completion.
 * `transaction` + `blockNumber` come straight from `POST /v1/join/prepare`.
 */
export async function proveLocally(args: {
  baseUrl: string;
  network: string;
  transaction: unknown;
  blockNumber: number;
  label?: string;
  onProgress?: (status: string) => void;
}): Promise<LocalProof> {
  const { baseUrl, network, transaction, blockNumber, label, onProgress } = args;

  const enqueue = await fetch(`${baseUrl}/v1/prove`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      network,
      label: label ?? "hexposed:join",
      payload: { transaction, block_number: blockNumber },
    }),
  });
  if (!enqueue.ok) {
    throw new Error(`dinner /v1/prove: HTTP ${enqueue.status} ${await enqueue.text()}`);
  }
  const { job_id: jobId } = (await enqueue.json()) as { job_id: string };
  if (!jobId) throw new Error("dinner /v1/prove returned no job_id");

  const deadline = Date.now() + PROVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    let job: DinnerJob;
    try {
      const r = await fetch(`${baseUrl}/v1/prove/jobs/${jobId}`);
      if (!r.ok) continue; // transient — keep polling
      job = (await r.json()) as DinnerJob;
    } catch {
      continue; // transient transport blip — keep polling
    }
    onProgress?.(job.status);
    if (job.status === "succeeded") {
      const proof = job.result?.proof;
      if (!proof) throw new Error("dinner job succeeded but carried no proof");
      return { proof, proof_facts: normaliseFacts(job.result?.proof_facts) };
    }
    if (job.status === "failed") {
      throw new Error(`local prove failed: ${job.error ?? "unknown error"}`);
    }
  }
  throw new Error(
    `local prove timed out after ${Math.round(PROVE_TIMEOUT_MS / 60_000)} min — proving stalled`,
  );
}
