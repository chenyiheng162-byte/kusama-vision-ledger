# kusama-vision-ledger

Lists every payout made by the Kusama Vision bounties, including the Cypherpunk Vision Fund (#3), and checks each one against Kusama Asset Hub state. No dependencies, no API key, no server.

```
node build.mjs                    # writes ledger.json, LEDGER.md and index.html (about two minutes)
node build.mjs --month 2026-10    # prints one month's payment report
npm test                          # offline tests
```

Needs Node 20 or later. `index.html` is one self-contained file. Its button repeats the check from the reader's own browser, against any archive node they choose. Use `--rpc` and `--second` to pick other nodes for the build.

Current output: [LEDGER.md](LEDGER.md), and monthly reports for [August](reports/2026-08.md), [October](reports/2026-10.md) and [December](reports/2026-12.md) 2026.

## How payouts are found

The `MultiAssetBounties` pallet numbers bounties and child bounties in order and keeps a counter for each. The tool reads those counters, then finds the blocks where each child bounty was created, settled and removed. It works for bounties that are already closed, because an archive node still has their old state.

Subsquare is used only for titles. Its list is compared with the chain, and any missing or different entry is reported.

## How a payout is checked

All of these must hold, in the one block where the payout was sent:

1. The child bounty's own record changes to "payout sent" and names this payee and value.
2. The child bounty's account loses exactly that value.
3. The payee's DOT balance rises by exactly that value.

The same reads are then made on a second node run by another operator. `build.mjs` exits with status 1 if a payout fails or the two nodes disagree. An asset other than DOT, or a payee that is not a plain account, stops the build, so nothing is guessed.

## Monthly report

For each bounty account: opening balance, money moved to child bounties, money returned from cancelled ones, closing balance, and whatever is left unexplained. In October 2026, for example, the unexplained column shows the Proof of Personhood bounty's remaining 159,918.22 DOT leaving when it closed.

## Related tools

[Kusama Vision Bounty Workbench](https://github.com/northvanedot/kusama-vision-bounty-workbench) walks curators through running a child bounty and also reads settled ones from archive state. This project is for readers: one list across all bounties, a pass or fail per payout, and reports.

## Limits

- If a payee sends or receives other DOT in the payout block, that row shows as a mismatch and needs a look by hand. So does a payout that failed and was sent again later.
- Titles come from Subsquare and are shown as written, including payouts whose title says "test".
- Two nodes can still be wrong together. Light-client proofs are out of scope.
- A matching row proves that the money moved. It says nothing about the quality of the work.

Built with AI assistance. MIT licence.
