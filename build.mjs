// Finds every Kusama Vision bounty payout from Kusama Asset Hub state and checks it on two nodes.
// usage: node build.mjs [--rpc URL] [--second URL]     writes ledger.json, LEDGER.md and index.html
//        node build.mjs --month 2026-10                prints that month's report from ledger.json and the chain
import { writeFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { DEFAULT_RPC, KEYS, balanceAt, bountyAccount, checkPayout, childAccount, decodeNumber, discover, firstBlock, fmtDot, reader, rpc, ss58Encode } from './lib.mjs';

const SECOND_RPC = 'https://asset-hub-kusama-rpc.n.dwellir.com';
const INDEX = 'https://kusama-api.subsquare.io/treasury';
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

export const cleanTitle = (t) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  if (!s || /[\u0000-\u001f\u007f\uFFFD]/.test(s)) return '(unreadable title)';
  if (s.startsWith('{')) { const m = s.match(/"title":"([^"]+)"/); if (m) return m[1]; }
  return s.slice(0, 120);
};

// Subsquare is only used for titles, and compared with the chain so that its gaps are reported.
export function compareIndex(rows, items) {
  const index = new Map(items.map((i) => [`${i.onchainData.parentBountyId}/${i.onchainData.childBountyId}`, i]));
  const notes = [];
  for (const r of rows) {
    const i = index.get(r.id);
    r.title = i ? cleanTitle(i.title) : '(title not available)';
    if (!i) notes.push(`${r.id} (${r.status}, ${fmtDot(r.value)} DOT) is on chain but missing from Subsquare`);
    else if (BigInt(i.onchainData.value) !== BigInt(r.value)) notes.push(`${r.id}: Subsquare shows ${fmtDot(i.onchainData.value)} DOT, the chain has ${fmtDot(r.value)}`);
    index.delete(r.id);
  }
  for (const id of index.keys()) notes.push(`${id} is on Subsquare but not on chain`);
  return notes;
}
export const sumBy = (rows, f) => rows.filter(f).reduce((s, r) => s + BigInt(r.value), 0n);

async function all(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const r = await fetch(`${INDEX}/${path}?page=${page}&page_size=50`, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`Subsquare ${path}: HTTP ${r.status}`);
    const j = await r.json();
    items.push(...j.items);
    if (items.length >= j.total || !j.items.length) return items;
  }
}
const finalized = async (url) => parseInt((await rpc(url, 'chain_getHeader', [await rpc(url, 'chain_getFinalizedHead', [])])).number, 16);

// The same fixed-block questions, put to a second node. Any difference is a problem.
export async function secondOpinion(read, head, bounties, rows) {
  const problems = [];
  if (decodeNumber(await read(KEYS.bountyCount(), head)) !== bounties.length) problems.push('the number of bounties differs');
  for (const b of bounties) if (decodeNumber(await read(KEYS.childCount(b.index), b.last)) !== b.children) problems.push(`bounty ${b.index}: the number of child bounties differs`);
  for (const r of rows.filter((x) => x.payee)) for (const p of await checkPayout(read, r)) problems.push(`${r.id}: ${p}`);
  return problems;
}

async function main(url, second) {
  const head = Math.min(await finalized(url), await finalized(second));
  const read = reader(url), read2 = reader(second);
  const time = async (b) => decodeNumber(await read(KEYS.now(), b));
  const { bounties, rows } = await discover(read, head);
  let index = null, names = [];
  try { [index, names] = await Promise.all([all('multi-asset-child-bounties'), all('multi-asset-bounties')]); } catch (e) { console.warn(`${e.message}; titles left out`); }
  const indexNotes = compareIndex(rows, index ?? []);
  for (const r of rows) {
    const problems = r.payee ? await checkPayout(read, r) : [];
    r.check = !r.payee ? 'n/a' : problems.length ? 'mismatch' : 'match';
    if (problems.length) r.problems = problems;
    r.created = { block: r.created, date: day(await time(r.created)) };
    r.settled = r.settleBlock && { block: r.settleBlock, date: day(await time(r.settleBlock)) };
    r.account = ss58Encode(childAccount(r.parent, r.child));
    r.payeeAddress = r.payee && ss58Encode(Uint8Array.from(Buffer.from(r.payee, 'hex')));
    console.log(r.id.padEnd(5), r.status.padEnd(9), r.check.padEnd(8), fmtDot(r.value).padStart(12), r.title, ...problems);
  }
  for (const b of bounties) {
    b.title = cleanTitle(names.find((n) => n.onchainData.bountyIndex === b.index)?.title ?? `Bounty ${b.index}`);
    b.state = b.removed ? 'closed' : 'open';
    b.address = ss58Encode(bountyAccount(b.index));
    b.balance = (await balanceAt(read, bountyAccount(b.index), head)).toString();
  }
  const nodeProblems = await secondOpinion(read2, head, bounties, rows);
  const out = { generatedAt: new Date().toISOString(), head, rpc: url, second, nodeProblems, indexNotes: index ? indexNotes : ['Subsquare did not answer, so titles are missing'], bounties, rows };
  await writeFile('ledger.json', JSON.stringify(out, null, 1) + '\n');
  await writeFile('LEDGER.md', markdown(out));
  const page = await readFile('page.html', 'utf8'), lib = await readFile('lib.mjs', 'utf8');
  await writeFile('index.html', page.replace('/*LIB*/', () => lib.replace(/^export /gm, '')).replace('/*DATA*/', () => JSON.stringify(out).replace(/</g, '\\u003c')));
  const bad = rows.filter((r) => r.check === 'mismatch').length;
  console.log(`\n${rows.length} child bounties found on chain. ${rows.filter((r) => r.check === 'match').length} payouts match, ${bad} do not.`);
  console.log(`Second node: ${nodeProblems.length ? nodeProblems.join('; ') : 'agrees'}. Subsquare: ${out.indexNotes.length ? out.indexNotes.join('; ') : 'agrees'}.`);
  if (bad || nodeProblems.length) process.exitCode = 1;
}

const esc = (s) => s.replace(/[|<>\\`]/g, ' ').replace(/[[\]]/g, '\\$&');
function markdown({ generatedAt, head, rpc: node, second, nodeProblems, indexNotes, bounties, rows }) {
  return `# Kusama Vision ledger

Generated ${generatedAt} at block ${head} from ${node}. All amounts in DOT.

Paid out: **${fmtDot(sumBy(rows, (r) => r.status === 'paid'))}**. Sent, not yet closed: ${fmtDot(sumBy(rows, (r) => r.status === 'awarded'))}. Open: ${fmtDot(sumBy(rows, (r) => r.status === 'open'))}.

- Second node (${second}): ${nodeProblems.length ? nodeProblems.map(esc).join('; ') : 'agrees on every count and payout'}
- Subsquare: ${indexNotes.length ? indexNotes.map(esc).join('; ') : 'lists the same child bounties with the same values'}

| Bounty | State | Child bounties | Balance now |
|---|---|---:|---:|
${bounties.map((b) => `| #${b.index} ${esc(b.title)} | ${b.state} | ${b.children} | ${fmtDot(b.balance)} |`).join('\n')}

| Id | Title | Status | DOT | Paid | Block | Chain check |
|---|---|---|---:|---|---:|---|
${rows.map((r) => `| ${r.id} | ${esc(r.title)} | ${r.status} | ${fmtDot(r.value)} | ${r.payee ? r.settled.date : ''} | ${r.payee ? r.settleBlock : ''} | ${r.check} |`).join('\n')}
`;
}

// One month, per bounty account. Everything except the last column comes from the child bounties;
// "other" is what is left over: top-ups, transfers between bounties, or anything unexpected.
export function monthFlows(rows, parent, start, end, opening, closing) {
  const own = rows.filter((r) => r.parent === parent), within = (b) => b !== null && b >= start && b < end;
  const funded = sumBy(own, (r) => within(r.created.block)), refunded = sumBy(own, (r) => r.status === 'cancelled' && within(r.settleBlock));
  const paid = sumBy(own, (r) => r.payee && within(r.settleBlock));
  return { funded, refunded, paid, other: closing - opening + funded - refunded };
}
async function report(month) {
  const m = /^(\d{4})-(\d\d)$/.exec(month ?? '');
  if (!m || +m[2] < 1 || +m[2] > 12) throw new Error('use --month YYYY-MM');
  const { rows, bounties, head, rpc: url } = JSON.parse(await readFile('ledger.json', 'utf8')), read = reader(url);
  const from = Date.UTC(+m[1], +m[2] - 1), to = Date.UTC(+m[1], +m[2]);
  const time = async (b) => decodeNumber(await read(KEYS.now(), b)), last = await time(head);
  if (last < from) throw new Error(`the ledger ends on ${day(last)}; rebuild it first`);
  const edge = (t) => firstBlock(0, head, async (b) => (await time(b)) >= t);
  const start = await edge(from), whole = last >= to, end = whole ? await edge(to) : head + 1;
  const inside = (b) => b !== null && b >= start && b < end;
  const lines = [];
  for (const b of bounties.filter((x) => x.created < end && (x.removed === null || x.removed >= start))) {
    const acct = bountyAccount(b.index), opening = await balanceAt(read, acct, start - 1), closing = await balanceAt(read, acct, end - 1);
    const f = monthFlows(rows, b.index, start, end, opening, closing);
    lines.push(`| #${b.index} | ${[opening, f.funded, f.refunded, f.other, closing, f.paid].map(fmtDot).join(' | ')} |`);
  }
  const paid = rows.filter((r) => r.payee && inside(r.settleBlock)), back = rows.filter((r) => r.status === 'cancelled' && inside(r.settleBlock));
  const list = (rs, none) => rs.length ? rs.sort((x, y) => x.settleBlock - y.settleBlock).map((r) => `- ${r.settled.date}, ${r.id}, ${esc(r.title)}: ${fmtDot(r.value)} DOT${r.payee ? ` to ${r.payeeAddress}` : ''} (block ${r.settleBlock}${r.check === 'mismatch' ? ', **does not match the chain**' : ''})`).join('\n') : none;
  return `# Kusama Vision payments, ${month}

Blocks ${start} to ${end - 1}${whole ? '' : `, month not finished (up to ${day(last)})`}. All amounts in DOT, read from Kusama Asset Hub.

**${fmtDot(sumBy(paid, () => true))} DOT paid in ${paid.length} payouts.**

## Payouts

${list(paid, 'None.')}

## Cancelled child bounties

${list(back, 'None.')}

## Bounty accounts

| Bounty | Opening | Moved to child bounties | Returned from cancelled | Other in or out | Closing | Paid to payees |
|---|---:|---:|---:|---:|---:|---:|
${lines.join('\n')}

"Other in or out" is what the child bounties do not explain, such as top-ups and transfers between bounties.
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  if (process.argv.includes('--month')) process.stdout.write(await report(arg('--month')));
  else await main(arg('--rpc') ?? DEFAULT_RPC, arg('--second') ?? SECOND_RPC);
}
