import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { blake2b, xxh64, twox128, toHex, fromHex, ss58Encode, ss58Decode, dotAccountKey, fmtDot } from './lib.mjs';
import { rowsFrom, totals } from './build.mjs';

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
test('rows: paid vs cancelled, and titles that are not text', () => {
  const mk = (i, title, events, value = 10000000000) => ({ title, onchainData: { parentBountyId: 1, childBountyId: i, value, address: 'x',
    assetKind: { v5: { assetId: { parents: 2, interior: { x1: [{ globalConsensus: { polkadot: null } }] } } } },
    beneficiary: { v4: { accountId: { interior: { x1: [{ accountId32: { id: '0x' + '11'.repeat(32) } }] } } } },
    timeline: events.map((method, n) => ({ method, indexer: { blockHeight: 100 + n, blockTime: 1e12 + n } })) } });
  const rows = rowsFrom([
    mk(0, 'a', ['ChildBountyCreated', 'BountyFundingProcessed', 'BountyAwarded', 'BountyPayoutProcessed']),
    mk(1, 'b', ['ChildBountyCreated', 'BountyFundingProcessed', 'BountyCanceled', 'BountyRefundProcessed']),
    mk(2, '\uFFFD\u0013\uFFFD', ['ChildBountyCreated']),
  ]);
  assert.deepEqual(rows.map((r) => r.status), ['paid', 'cancelled', 'open']);
  assert.equal(rows[0].payBlock, 102);
  assert.equal(rows[2].title, '(unreadable title)');
  assert.equal(totals(rows).paid, 10000000000n);
});
test('an unknown asset is refused, not summed as DOT', () => {
  assert.throws(() => rowsFrom([{ title: 'x', onchainData: { parentBountyId: 1, childBountyId: 9, value: 1, assetKind: { v5: { assetId: { parents: 1, interior: { here: null } } } }, timeline: [] } }]), /not DOT/);
});
