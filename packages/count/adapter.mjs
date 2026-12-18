// The real cryptography, the same libraries (and versions) as packages/cli/ev.mjs: libsodium for the keys and signatures, Shamir secret sharing for the key shares.
import _s from 'libsodium-wrappers'; import { split, combine } from 'shamir-secret-sharing';
await _s.ready; const S = _s;
export const real = {
  boxKeypair: async () => { const k = S.crypto_box_keypair(); return { publicKey: k.publicKey, privateKey: k.privateKey }; },
  signKeypair: async () => { const k = S.crypto_sign_keypair(); return { publicKey: k.publicKey, privateKey: k.privateKey }; },
  split: (secret, parts, needed) => split(secret, parts, needed),
  combine: (shares) => combine(shares),
  publicFromPrivate: async (sk) => S.crypto_scalarmult_base(sk),
  sealOpen: async (ct, pk, sk) => { try { return S.crypto_box_seal_open(ct, pk, sk); } catch { return null; } },   // libsodium throws when the key is wrong
  signDetached: async (msg, sk) => S.crypto_sign_detached(msg, sk),
  verifyDetached: async (sig, msg, pk) => S.crypto_sign_verify_detached(sig, msg, pk),
};
