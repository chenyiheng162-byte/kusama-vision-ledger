# kusama-vision-ledger

Lists every payout made by the Kusama Vision bounties and checks each one against Kusama Asset Hub state. No dependencies, no API key, no server.

```
node build.mjs          # writes ledger.json, LEDGER.md and index.html
npm test                # offline tests
```

Needs Node 20 or later. `index.html` is one self-contained file. It has a button that repeats the check from the reader's own browser, against any archive node they choose. To build from another node: `node build.mjs --rpc https://...`

## How a payout is checked

1. Subsquare's public API supplies the list of bounties and child bounties, with block numbers.
2. For each paid child bounty, the tool reads the payee's DOT balance (`ForeignAssets.Account`) at the block of the `BountyAwarded` event and at the block before it.
3. The difference has to equal the stated amount exactly. Anything else is reported as a mismatch and `build.mjs` exits with status 1.

A payout of an asset other than DOT stops the build, so it can't be added up as DOT by mistake.

## Related tools

[Kusama Vision Bounty Workbench](https://github.com/northvanedot/kusama-vision-bounty-workbench) helps curators run child bounties step by step. This project is a read-only ledger for the public.

## Limits

- A payout that Subsquare leaves out would also be missing here. Finding child bounties from the chain itself is planned.
- If a payee receives other DOT in the same block, the row shows as a mismatch and needs a look by hand.
- The node is trusted to report its state honestly. Asking a second, independent node reduces that risk.
- A matching row proves that the money moved. It says nothing about the quality of the work.

Built with AI assistance. MIT licence.
