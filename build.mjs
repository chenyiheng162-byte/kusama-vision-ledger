// Finds Kusama Vision bounties through Subsquare, then re-checks every payout against chain state.
// usage: node build.mjs [--rpc URL]     writes ledger.json, LEDGER.md and index.html
import { writeFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { DEFAULT_RPC, balanceDelta, dotBalance, fmtDot, fromHex, ss58Decode, ss58Encode } from './lib.mjs';

const INDEX = 'https://kusama-api.subsquare.io/treasury';

const assertDot = (o) => {
  const a = o.assetKind?.v5?.assetId;
  const j = a?.interior?.x1?.[0]?.globalConsensus;
  if (a?.parents !== 2 || !j || !('polkadot' in j)) throw new Error(`bounty ${o.parentBountyId ?? ''}/${o.childBountyId ?? o.bountyIndex}: asset is not DOT`);
};
const cleanTitle = (t) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  if (!s || /[\u0000-\u001f\u007f\uFFFD]/.test(s)) return '(unreadable title)';
  if (s.startsWith('{')) { const m = s.match(/"title":"([^"]+)"/); if (m) return m[1]; }
  return s.slice(0, 120);
};
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

export function rowsFrom(items) {
  return items.map(({ title, onchainData: o }) => {
    assertDot(o);
    const at = (m) => o.timeline.find((t) => t.method === m)?.indexer;
    const pay = at('BountyAwarded'), confirmed = at('BountyPayoutProcessed');
    const id = (o.beneficiary?.v4 ?? o.beneficiary?.v5)?.accountId?.interior?.x1?.[0]?.accountId32?.id ?? null;
    return {
      id: `${o.parentBountyId}/${o.childBountyId}`, parent: o.parentBountyId, child: o.childBountyId, title: cleanTitle(title),
      status: at('BountyCanceled') ? 'cancelled' : pay && confirmed ? 'paid' : pay ? 'awarded' : 'open',
      value: BigInt(o.value).toString(), account: o.address, payee: id,
      created: at('ChildBountyCreated') ? day(at('ChildBountyCreated').blockTime) : null,
      payBlock: pay?.blockHeight ?? null, payDate: pay ? day(pay.blockTime) : null,
      confirmedDate: confirmed ? day(confirmed.blockTime) : null,
    };
  }).sort((a, b) => a.parent - b.parent || a.child - b.child);
}
export function totals(rows) {
  const sum = (f) => rows.filter(f).reduce((s, r) => s + BigInt(r.value), 0n);
  return { paid: sum((r) => r.status === 'paid'), awarded: sum((r) => r.status === 'awarded'), open: sum((r) => r.status === 'open') };
}

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
async function all(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const j = await getJson(`${INDEX}/${path}?page=${page}&page_size=50`);
    items.push(...j.items);
    if (items.length >= j.total || !j.items.length) {
      if (items.length !== j.total) throw new Error(`${path}: got ${items.length} of ${j.total}`);
      return items;
    }
  }
}

async function main() {
  const i = process.argv.indexOf('--rpc');
  const url = i > 0 ? process.argv[i + 1] : DEFAULT_RPC;
  const rows = rowsFrom(await all('multi-asset-child-bounties'));
  for (const r of rows) {
    if (r.status === 'paid' || r.status === 'awarded') {
      const delta = await balanceDelta(url, fromHex(r.payee), r.payBlock);
      r.delta = delta.toString();
      r.check = delta === BigInt(r.value) ? 'match' : 'mismatch';
    } else r.check = 'n/a';
    if (r.payee) r.payee = ss58Encode(fromHex(r.payee));
    console.log(r.id.padEnd(5), r.status.padEnd(9), r.check.padEnd(8), fmtDot(r.value).padStart(12), r.title);
  }
  const parents = [];
  for (const { onchainData: o, title } of await all('multi-asset-bounties')) {
    assertDot(o);
    parents.push({ index: o.bountyIndex, title: cleanTitle(title), state: o.state.state, address: o.address, value: BigInt(o.value).toString(), balance: (await dotBalance(url, ss58Decode(o.address))).toString() });
  }
  parents.sort((a, b) => a.index - b.index);
  const out = { generatedAt: new Date().toISOString(), rpc: url, index: INDEX, parents, rows };
  await writeFile('ledger.json', JSON.stringify(out, null, 1) + '\n');
  await writeFile('LEDGER.md', markdown(out));
  const page = await readFile('page.html', 'utf8'), lib = await readFile('lib.mjs', 'utf8');
  const data = JSON.stringify(out).replace(/</g, '\\u003c');
  await writeFile('index.html', page.replace('/*LIB*/', () => lib.replace(/^export /gm, '')).replace('/*DATA*/', () => data));
  const bad = rows.filter((r) => r.check === 'mismatch');
  console.log(`\n${rows.filter((r) => r.check === 'match').length} payouts match chain state, ${bad.length} do not`);
  if (bad.length) process.exitCode = 1;
}

function markdown({ generatedAt, rpc, parents, rows }) {
  const t = totals(rows), esc = (s) => s.replace(/[|<>]/g, ' ');
  return `# Kusama Vision ledger

Generated ${generatedAt} from ${rpc}. All amounts in DOT.

Paid out: **${fmtDot(t.paid)}**. Awarded, not yet confirmed: ${fmtDot(t.awarded)}. Open: ${fmtDot(t.open)}.

| Bounty | State | Balance now |
|---|---|---:|
${parents.map((p) => `| #${p.index} ${esc(p.title)} | ${p.state} | ${fmtDot(p.balance)} |`).join('\n')}

| Id | Title | Status | DOT | Paid | Block | Chain check |
|---|---|---|---:|---|---:|---|
${rows.map((r) => `| ${r.id} | ${esc(r.title)} | ${r.status} | ${fmtDot(r.value)} | ${r.payDate ?? ''} | ${r.payBlock ?? ''} | ${r.check} |`).join('\n')}
`;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
