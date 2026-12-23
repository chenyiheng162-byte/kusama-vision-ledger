import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DOT, KEYS, blake2b, bountyAccount, checkPayout, childAccount, decodeBounty, decodeChild, discover, dotAccountKey, firstBlock, fmtDot, fromHex, ss58Decode, ss58Encode, toHex, twox128, xxh64 } from './lib.mjs';
import { cleanTitle, compareIndex, monthFlows, secondOpinion } from './build.mjs';

const bytes = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 255);
test('blake2b-512 matches OpenSSL on lengths around the block size', () => {
  for (const n of [0, 1, 3, 127, 128, 129, 255, 256, 257, 1000])
    assert.equal(toHex(blake2b(bytes(n), 64)), createHash('blake2b512').update(bytes(n)).digest('hex'), `len ${n}`);
});
test('xxh64 published vectors', () => {
  const s = (x) => new TextEncoder().encode(x);
  assert.equal(xxh64(s('')).toString(16), 'ef46db3751d8e999');
  assert.equal(xxh64(s('abc')).toString(16), '44bc2cf5ad770999');
});
test('twox128 gives the well-known System.Account prefix', () => {
  assert.equal(toHex(twox128('System')) + toHex(twox128('Account')), '26aa394eea5630e07c48ae0c9558cef7b99d880ec681799c0cf30e8886371da9');
});
test('ss58 round trip and checksum', () => {
  const pub = fromHex('d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d'); // Alice
  assert.equal(ss58Encode(pub, 42), '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY');
  assert.deepEqual(ss58Decode(ss58Encode(pub, 2)), pub);
  assert.throws(() => ss58Decode('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQZ'));
});
test('storage key shape', () => {
  const k = dotAccountKey(new Uint8Array(32));
  assert.equal(k.length, 2 + 2 * (16 + 16 + 16 + 4 + 16 + 32));
  assert.throws(() => fromHex('0xabc'));
});
test('fmtDot truncates and keeps sign', () => {
  assert.equal(fmtDot(52141800000000n), '5,214.18');
  assert.equal(fmtDot(-1n * 15000000000n), '-1.50');
});

// Real storage of child bounty 1/6 before and at its payout block, and of bounty 3
const FUNDED = '0x01000000008a77356c2f000000000000000000001f4c8cd237e131ac2a1cd2b620dce40bfa9b6b87817cb518a1594801d407832203eefa063379e31afb376023d1ce0592627f7176fab5dd05f3539a300596f49814';
const SENT = '0x01000000008a77356c2f000000000000000000001f4c8cd237e131ac2a1cd2b620dce40bfa9b6b87817cb518a1594801d407832205eefa063379e31afb376023d1ce0592627f7176fab5dd05f3539a300596f4981404000000010100fceda638ed0b7813e586eb44785aa536a5fdbdca7bce73f6e205009ddb58300201ffffffffffffffff';
const BOUNTY = '0x0500000201090200c0ecc376ae050000000000000000003b95068048f4db56db684010dfbe7d4a60f557dceeee57f05844657519a1796103037a854f0918e502caa7c021a442b29bbb3d9dab4441b0b21081e7619f6c9fea';
const PAYEE = 'fceda638ed0b7813e586eb44785aa536a5fdbdca7bce73f6e205009ddb583002';
test('decodes real records', () => {
  assert.deepEqual(decodeChild(SENT), { parent: 1, value: 52141800000000n, status: 5, payee: PAYEE });
  assert.equal(decodeChild(FUNDED).payee, null);
  assert.equal(decodeBounty(BOUNTY).value, 159920n * DOT);
});
test('anything unexpected is refused, not guessed', () => {
  assert.throws(() => decodeBounty(BOUNTY.replace('01090200', '01090300')), /not DOT/); // GlobalConsensus(Kusama)
  assert.throws(() => decodeChild(SENT.replace('04000000010100', '04010000010100')), /plain account/);
  assert.throws(() => decodeChild(FUNDED.slice(0, 2 + 104) + '09'), /unknown child bounty status/);
});
test('derived accounts match the ones Subsquare shows', () => {
  assert.equal(ss58Encode(bountyAccount(3)), 'F3opxRbN5ZbjJNU51X1e4c43R4K3YYApQV1e5zEP8Xtqkx4');
  assert.equal(ss58Encode(childAccount(1, 6)), 'F3opxRbN5ZbjJNU51X1hNuqUSiyPzaUTey7JAABqagCWs9f');
});
test('firstBlock finds the change, including at both ends', async () => {
  for (const at of [1, 2, 50, 99, 100]) assert.equal(await firstBlock(0, 100, async (b) => b >= at), at);
});

// A small fake chain: each key has [from block, value] steps. Bounty 0 closes; bounty 1 stays open.
const le = (v, n) => { let s = ''; for (let i = 0; i < n; i++) s += Number((BigInt(v) >> BigInt(8 * i)) & 255n).toString(16).padStart(2, '0'); return s; };
const child = (p, status, value = DOT) => '0x' + le(p, 4) + le(value, 16) + '00'.repeat(32) + le(status, 1) + 'aa'.repeat(32) + (status === 5 ? '04000000010100' + PAYEE + '01' + 'ff'.repeat(8) : '');
const bal = (v) => '0x' + le(v, 16);
const chain = () => new Map([
  [KEYS.bountyCount(), [[10, '0x' + le(1, 4)], [40, '0x' + le(2, 4)]]],
  [KEYS.bounty(0), [[10, BOUNTY], [60, null]]],
  [KEYS.bounty(1), [[40, BOUNTY]]],
  [KEYS.childCount(0), [[12, '0x' + le(1, 4)], [15, '0x' + le(2, 4)], [60, null]]],
  [KEYS.childCount(1), [[70, '0x' + le(1, 4)]]],
  [KEYS.child(0, 0), [[12, child(0, 1)], [20, child(0, 5)], [30, null]]],
  [KEYS.child(0, 1), [[15, child(0, 1)], [22, child(0, 4)], [35, null]]],
  [KEYS.child(1, 0), [[70, child(1, 3)]]],
  [dotAccountKey(childAccount(0, 0)), [[12, bal(DOT)], [20, null]]],
  [dotAccountKey(fromHex(PAYEE)), [[5, bal(7n)], [20, bal(DOT + 7n)]]],
]);
const readerOf = (m) => async (key, block) => (m.get(key) ?? []).filter(([b]) => b <= block).at(-1)?.[1] ?? null;
const ids = (rows) => rows.map((r) => [r.id, r.status, r.created, r.settleBlock, r.removed]);
test('discovery finds paid, cancelled and open children, also under a closed bounty', async () => {
  const { bounties, rows } = await discover(readerOf(chain()), 100);
  assert.deepEqual(bounties.map((b) => [b.created, b.removed, b.children]), [[10, 60, 2], [40, null, 1]]);
  assert.deepEqual(ids(rows), [['0/0', 'paid', 12, 20, 30], ['0/1', 'cancelled', 15, 22, 35], ['1/0', 'open', 70, null, null]]);
});
test('a payout must leave the child account and reach the payee', async () => {
  const m = chain(), [row] = (await discover(readerOf(m), 100)).rows;
  assert.deepEqual(await checkPayout(readerOf(m), row), []);
  assert.match((await checkPayout(readerOf(m), { ...row, settleBlock: 19 })).join(), /not sent|another payee/);
  m.set(dotAccountKey(childAccount(0, 0)), [[12, bal(DOT)]]); // payee gained DOT, but not from here
  assert.deepEqual(await checkPayout(readerOf(m), row), ['child bounty account changed by 0.00']);
  m.set(dotAccountKey(fromHex(PAYEE)), [[5, bal(7n)]]);
  assert.equal((await checkPayout(readerOf(m), row)).length, 2);
});
test('a second node that hides or changes something is caught', async () => {
  const { bounties, rows } = await discover(readerOf(chain()), 100), m = chain();
  assert.deepEqual(await secondOpinion(readerOf(m), 100, bounties, rows), []);
  m.set(KEYS.childCount(1), []);
  m.set(KEYS.child(0, 0), [[12, child(0, 1)], [20, child(0, 5, 2n * DOT)], [30, null]]);
  assert.deepEqual(await secondOpinion(readerOf(m), 100, bounties, rows), ['bounty 1: the number of child bounties differs', '0/0: record names another payee or value']);
});
test('a row deleted from Subsquare is reported and stays in the ledger', () => {
  const rows = [{ id: '1/0', status: 'paid', value: '10000000000' }, { id: '1/1', status: 'paid', value: '20000000000' }];
  const item = (c, value) => ({ title: `t${c}`, onchainData: { parentBountyId: 1, childBountyId: c, value } });
  assert.deepEqual(compareIndex(rows, [item(0, 10000000000), item(1, 20000000000)]), []);
  assert.deepEqual(compareIndex(rows, [item(0, 10000000000)]), ['1/1 (paid, 2.00 DOT) is on chain but missing from Subsquare']);
  assert.deepEqual(compareIndex(rows, [item(0, 5), item(1, 20000000000), item(2, 1)]).length, 2);
  assert.equal(rows.length, 2);
  assert.equal(cleanTitle('\uFFFD\u0013\uFFFD'), '(unreadable title)');
});
test('month flows add up, with the unexplained part shown', () => {
  const rows = [
    { parent: 1, status: 'paid', payee: PAYEE, value: '30', created: { block: 10 }, settleBlock: 12 },
    { parent: 1, status: 'cancelled', payee: null, value: '5', created: { block: 3 }, settleBlock: 19 },
    { parent: 1, status: 'paid', payee: PAYEE, value: '9', created: { block: 20 }, settleBlock: 21 },
  ];
  assert.deepEqual(monthFlows(rows, 1, 10, 20, 100n, 175n), { funded: 30n, refunded: 5n, paid: 30n, other: 100n });
});
