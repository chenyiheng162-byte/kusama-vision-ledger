// Storage-key hashing, minimal SCALE reads and balance checks for Kusama Asset Hub.
// Runs unchanged in Node and in the browser. No dependencies.

const M = (1n << 64n) - 1n;
export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (h) => {
  const s = h.replace(/^0x/, '');
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('bad hex');
  return Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(2 * i, 2 * i + 2), 16));
};
const concat = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
const le = (b, i, n) => { let v = 0n; for (let k = n - 1; k >= 0; k--) v = (v << 8n) | BigInt(b[i + k]); return v; };
const leBytes = (v, n) => Uint8Array.from({ length: n }, (_, i) => Number((v >> BigInt(8 * i)) & 255n));

// ---- xxHash64 (twox128 is two of them, seeds 0 and 1)
const [P1, P2, P3, P4, P5] = [11400714785074694791n, 14029467366897019727n, 1609587929392839161n, 9650029242287828579n, 2870177450012600261n];
const rotl = (x, r) => ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M;
const round = (a, v) => (rotl((a + v * P2) & M, 31) * P1) & M;
export function xxh64(d, seed = 0n) {
  let i = 0, h;
  if (d.length >= 32) {
    const v = [(seed + P1 + P2) & M, (seed + P2) & M, seed, (seed - P1) & M];
    for (; i <= d.length - 32;) for (let j = 0; j < 4; j++, i += 8) v[j] = round(v[j], le(d, i, 8));
    h = (rotl(v[0], 1) + rotl(v[1], 7) + rotl(v[2], 12) + rotl(v[3], 18)) & M;
    for (const a of v) h = ((h ^ round(0n, a)) * P1 + P4) & M;
  } else h = (seed + P5) & M;
  h = (h + BigInt(d.length)) & M;
  for (; i + 8 <= d.length; i += 8) h = (rotl(h ^ round(0n, le(d, i, 8)), 27) * P1 + P4) & M;
  if (i + 4 <= d.length) { h = (rotl(h ^ ((le(d, i, 4) * P1) & M), 23) * P2 + P3) & M; i += 4; }
  for (; i < d.length; i++) h = (rotl(h ^ ((BigInt(d[i]) * P5) & M), 11) * P1) & M;
  h = ((h ^ (h >> 33n)) * P2) & M;
  h = ((h ^ (h >> 29n)) * P3) & M;
  return h ^ (h >> 32n);
}
export const twox128 = (s) => { const d = new TextEncoder().encode(s); return concat(leBytes(xxh64(d, 0n), 8), leBytes(xxh64(d, 1n), 8)); };

// ---- BLAKE2b, unkeyed
const IV = [0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n, 0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n];
const SIGMA = ['0123456789abcdef', 'ea489fd61c02b753', 'b8c052fdae367194', '7931dcbe265a40f8', '905724afe1bc683d', '2c6a0b834d75fe19', 'c51fed4a0763928b', 'db7ec13950f4862a', '6fe9b308c2d714a5', 'a2847615fb9e3cd0'].map((s) => [...s].map((c) => parseInt(c, 16)));
const rotr = (x, r) => rotl(x, 64 - r);
export function blake2b(data, outLen) {
  const h = [...IV];
  h[0] ^= BigInt(0x01010000 ^ outLen);
  const blocks = Math.max(1, Math.ceil(data.length / 128));
  for (let b = 0; b < blocks; b++) {
    const chunk = new Uint8Array(128);
    chunk.set(data.subarray(b * 128, b * 128 + 128));
    const m = Array.from({ length: 16 }, (_, i) => le(chunk, i * 8, 8));
    const v = [...h, ...IV];
    v[12] ^= BigInt(Math.min((b + 1) * 128, data.length));
    if (b === blocks - 1) v[14] ^= M;
    const G = (a, bb, c, d, x, y) => {
      v[a] = (v[a] + v[bb] + x) & M; v[d] = rotr(v[d] ^ v[a], 32);
      v[c] = (v[c] + v[d]) & M; v[bb] = rotr(v[bb] ^ v[c], 24);
      v[a] = (v[a] + v[bb] + y) & M; v[d] = rotr(v[d] ^ v[a], 16);
      v[c] = (v[c] + v[d]) & M; v[bb] = rotr(v[bb] ^ v[c], 63);
    };
    for (let r = 0; r < 12; r++) {
      const s = SIGMA[r % 10];
      G(0, 4, 8, 12, m[s[0]], m[s[1]]); G(1, 5, 9, 13, m[s[2]], m[s[3]]);
      G(2, 6, 10, 14, m[s[4]], m[s[5]]); G(3, 7, 11, 15, m[s[6]], m[s[7]]);
      G(0, 5, 10, 15, m[s[8]], m[s[9]]); G(1, 6, 11, 12, m[s[10]], m[s[11]]);
      G(2, 7, 8, 13, m[s[12]], m[s[13]]); G(3, 4, 9, 14, m[s[14]], m[s[15]]);
    }
    for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
  }
  return concat(...h.map((x) => leBytes(x, 8))).slice(0, outLen);
}
const blake2_128Concat = (b) => concat(blake2b(b, 16), b);

// ---- SS58
const A58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ss58sum = (b) => blake2b(concat(new TextEncoder().encode('SS58PRE'), b), 64).slice(0, 2);
export function ss58Encode(pub, prefix = 2) { // prefix 2 = Kusama; single-byte prefixes only
  const body = concat([prefix], pub), full = concat(body, ss58sum(body));
  let n = 0n, s = '';
  for (const x of full) n = n * 256n + BigInt(x);
  for (; n > 0n; n /= 58n) s = A58[Number(n % 58n)] + s;
  for (const x of full) { if (x) break; s = '1' + s; }
  return s;
}
export function ss58Decode(s) {
  let n = 0n;
  for (const c of s) { const i = A58.indexOf(c); if (i < 0) throw new Error('bad ss58 character'); n = n * 58n + BigInt(i); }
  let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex;
  const full = fromHex(hex);
  if (full.length !== 35) throw new Error('unexpected ss58 length');
  const body = full.slice(0, 33), sum = ss58sum(body);
  if (sum[0] !== full[33] || sum[1] !== full[34]) throw new Error('bad ss58 checksum');
  return body.slice(1);
}

// ---- Chain reads
// DOT as Kusama Asset Hub names it: { parents: 2, interior: X1(GlobalConsensus(Polkadot)) }
export const DOT_LOCATION = Uint8Array.of(2, 1, 9, 2);
export const DOT = 10n ** 10n;
export const DEFAULT_RPC = 'https://kusama-asset-hub-rpc.polkadot.io';
export const dotAccountKey = (pub) =>
  '0x' + toHex(concat(twox128('ForeignAssets'), twox128('Account'), blake2_128Concat(DOT_LOCATION), blake2_128Concat(pub)));

export async function rpc(url, method, params, tries = 3) {
  for (let t = 1; ; t++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (j.error) throw new Error(`${method}: ${j.error.message}`);
      return j.result;
    } catch (e) { if (t >= tries) throw e; await new Promise((ok) => setTimeout(ok, 500 * t)); }
  }
}
// ---- The multi-asset bounties pallet
const u32 = (n) => leBytes(BigInt(n), 4);
const twox64Concat = (b) => concat(leBytes(xxh64(b, 0n), 8), b);
const pallet = (item, ...keys) => '0x' + toHex(concat(twox128('MultiAssetBounties'), twox128(item), ...keys.map((k) => twox64Concat(u32(k)))));
export const KEYS = {
  bountyCount: () => pallet('BountyCount'),
  bounty: (p) => pallet('Bounties', p),
  childCount: (p) => pallet('TotalChildBountiesPerParent', p),
  child: (p, c) => pallet('ChildBounties', p, c),
  now: () => '0x' + toHex(concat(twox128('Timestamp'), twox128('Now'))),
};
// Accounts are derived from the treasury pallet id, a tag and the bounty numbers, so no indexer is needed to know them.
const subAccount = (tag, ...n) => {
  const out = new Uint8Array(32);
  out.set(concat(new TextEncoder().encode('modlpy/trsry' + tag), ...n.map(u32)));
  return out;
};
export const bountyAccount = (p) => subAccount('mbt', p);
export const childAccount = (p, c) => subAccount('mcb', p, c);

export const decodeNumber = (raw) => (raw === null ? 0 : Number(le(fromHex(raw), 0, fromHex(raw).length)));
export const STATUS = ['funding', 'funded', 'curator unassigned', 'active', 'refunding', 'payout sent'];
const AWARDED = 5, REFUNDING = 4;
// ChildBounty { parent: u32, value: u128, metadata: H256, status: enum }
export function decodeChild(raw) {
  const b = fromHex(raw), status = b[52];
  if (!(status in STATUS)) throw new Error(`unknown child bounty status ${status}`);
  const out = { parent: Number(le(b, 0, 4)), value: le(b, 4, 16), status, payee: null };
  if (status === AWARDED) {
    // curator (32 bytes), then the beneficiary: version 4 or 5, "this chain", AccountId32 with no network
    const v = b.subarray(85, 124);
    if (![4, 5].includes(v[0]) || toHex(v.subarray(1, 7)) !== '000000010100') throw new Error('payee is not a plain account on this chain');
    out.payee = toHex(v.subarray(7, 39));
  }
  return out;
}
// Bounty { asset: VersionedLocatableAsset, value: u128, metadata: H256, status: enum }. Only DOT is accepted.
export function decodeBounty(raw) {
  const b = fromHex(raw);
  if (![4, 5].includes(b[0]) || toHex(b.subarray(1, 7)) !== '0000' + toHex(DOT_LOCATION)) throw new Error('bounty asset is not DOT');
  return { value: le(b, 7, 16) };
}

// A reader is (key, block) => raw storage or null. Block hashes are cached.
export function reader(url) {
  const hashes = new Map();
  return async (key, block) => {
    if (!hashes.has(block)) hashes.set(block, rpc(url, 'chain_getBlockHash', [block]));
    const hash = await hashes.get(block);
    if (!hash) throw new Error(`no block ${block}`);
    return rpc(url, 'state_getStorage', [key, hash]);
  };
}
export const balanceAt = async (read, pub, block) => {
  const raw = await read(dotAccountKey(pub), block);
  return raw === null ? 0n : le(fromHex(raw), 0, 16); // balance is the first field; no entry means zero
};
// Smallest block in (lo, hi] where test is true. It must be false at lo, true at hi, and change once.
export async function firstBlock(lo, hi, test) {
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (await test(mid)) hi = mid; else lo = mid; }
  return hi;
}
// Everything about one settled child bounty that can be read at fixed blocks.
// A payout is proven when its own record names the payee and value, the child bounty's account
// loses that value, and the payee gains it, all in the one block where the payout was sent.
export async function checkPayout(read, { parent, child, value, payee, settleBlock }) {
  const key = KEYS.child(parent, child), from = childAccount(parent, child), to = fromHex(payee), v = BigInt(value);
  const [r0, r1, f0, f1, t0, t1] = await Promise.all([
    read(key, settleBlock - 1), read(key, settleBlock),
    balanceAt(read, from, settleBlock - 1), balanceAt(read, from, settleBlock),
    balanceAt(read, to, settleBlock - 1), balanceAt(read, to, settleBlock),
  ]);
  const problems = [];
  if (r0 === null || decodeChild(r0).status === AWARDED) problems.push('payout was not sent in this block');
  const rec = r1 === null ? null : decodeChild(r1);
  if (!rec || rec.status !== AWARDED || rec.payee !== payee || rec.value !== v) problems.push('record names another payee or value');
  if (f0 - f1 !== v) problems.push(`child bounty account changed by ${fmtDot(f1 - f0)}`);
  if (t1 - t0 !== v) problems.push(`payee balance changed by ${fmtDot(t1 - t0)}`);
  return problems;
}

// Finds every bounty and child bounty from chain state alone.
// The pallet numbers them in order and keeps the counters, so a payout cannot be skipped without a gap showing.
export async function discover(read, head) {
  const count = decodeNumber(await read(KEYS.bountyCount(), head));
  const bounties = await Promise.all(Array.from({ length: count }, async (_, p) => {
    const created = await firstBlock(0, head, async (b) => decodeNumber(await read(KEYS.bountyCount(), b)) > p);
    const live = (await read(KEYS.bounty(p), head)) !== null;
    const removed = live ? null : await firstBlock(created, head, async (b) => (await read(KEYS.bounty(p), b)) === null);
    const last = live ? head : removed - 1; // counters of a closed bounty are deleted with it
    decodeBounty(await read(KEYS.bounty(p), last));
    const children = decodeNumber(await read(KEYS.childCount(p), last));
    return { index: p, created, removed, last, children };
  }));
  const rows = await Promise.all(bounties.flatMap((b) => Array.from({ length: b.children }, (_, c) => findChild(read, head, b, c))));
  return { bounties, rows };
}
async function findChild(read, head, { index: parent, created: start, last }, child) {
  const key = KEYS.child(parent, child);
  const created = await firstBlock(start - 1, last, async (b) => decodeNumber(await read(KEYS.childCount(parent), b)) > child);
  const live = (await read(key, head)) !== null;
  const removed = live ? null : await firstBlock(created, head, async (b) => (await read(key, b)) === null);
  const end = live ? head : removed - 1;
  const rec = decodeChild(await read(key, end));
  const settled = rec.status === AWARDED || rec.status === REFUNDING;
  const settleBlock = settled ? await firstBlock(created - 1, end, async (b) => {
    const raw = b < created ? null : await read(key, b);
    return raw !== null && decodeChild(raw).status >= REFUNDING;
  }) : null;
  const status = rec.status === AWARDED ? (live ? 'awarded' : 'paid') : rec.status === REFUNDING ? 'cancelled' : 'open';
  return { id: `${parent}/${child}`, parent, child, status, value: rec.value.toString(), payee: rec.payee, created, settleBlock, removed };
}
export const fmtDot = (v) => {
  const n = BigInt(v), s = n < 0n ? '-' : '', a = n < 0n ? -n : n;
  const frac = (a % DOT).toString().padStart(10, '0').slice(0, 2);
  return `${s}${(a / DOT).toLocaleString('en-US')}.${frac}`;
};
