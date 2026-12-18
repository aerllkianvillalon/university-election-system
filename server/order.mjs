// Candidate order on a voter's ballot. Alphabetical order favours names at the top of the list, so the order can be shuffled per voter.
// The shuffle is deterministic: the same voter and contest always give the same order (a reload or a second device shows the same ballot),
// and different voters get different orders. Nothing is stored, and the order says nothing about how anyone voted.
import crypto from 'node:crypto';

// Uniform integer in [0, n) from a SHA-256 stream keyed by `seed`. Rejection sampling removes modulo bias.
function stream(seed) {
  let counter = 0, block = Buffer.alloc(0), pos = 0;
  return (n) => {
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) {
      if (pos + 4 > block.length) { block = crypto.createHash('sha256').update(seed).update(`:${counter++}`).digest(); pos = 0; }
      const v = block.readUInt32BE(pos); pos += 4;
      if (v < limit) return v % n;
    }
  };
}

// Fisher-Yates over a copy; `items` is not changed.
export function shuffled(items, seed) {
  const out = items.slice(), next = stream(String(seed));
  for (let i = out.length - 1; i > 0; i--) { const j = next(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

export const ORDER_MODES = ['alpha', 'random'];
export function orderMode(value = process.env.BALLOT_ORDER) {
  const mode = (value || 'alpha').toLowerCase();
  if (!ORDER_MODES.includes(mode)) throw new Error(`BALLOT_ORDER must be one of: ${ORDER_MODES.join(', ')}`);
  return mode;
}
