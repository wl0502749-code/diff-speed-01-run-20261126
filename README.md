# diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/wl0502749-code/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/wl0502749-code/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A fast drop-in for makefun-diff 1.0.0: `solve.js` returns, for every case's `{ old, new }`, exactly the patch makefun-diff returns — same Myers edit script, same tie-breaks, same patch layout — only faster. Lines are interned to small integers once, the greedy search keeps the furthest-reaching x per diagonal per d in flat `Int32Array`s, and the script is recovered by backtracking the stored V rows.

## How it works

- **Interning.** Each distinct line (its trailing `\n`, or its absence, included) gets one small integer id, shared across the process's cases, so every comparison inside the search is a single integer compare and the patch output still recovers the exact original line text.
- **The same greedy search.** Common prefix, then common suffix, then Myers's greedy search over the middle slices: diagonals from `-d` to `d`, deletion preferred on a tie, no move past either text's end, no edge pruning, snakes followed as far as they go. The only change from the house baseline is representation: the furthest-reaching x per diagonal per d lives in one `Int32Array` per d instead of a linked list of path components, the two edge diagonals are handled outside the inner loop (each has a single candidate), and one step's insertion path is carried over as the next step's deletion path.
- **Backtracking.** The stored V rows are walked back down, redoing each step's choice with the same rule, which reproduces the forward search's path exactly — verified byte-for-byte against makefun-diff on the practice set, on a freshly drawn generator set, and on 3,028 fuzz cases (empty texts, missing final newlines, CRLF, repeated lines, moved blocks).

## Run it

```sh
node main.ts
```

`main.ts` reads every case from `/input/cases.json` (or `$MAKEFUN_INPUT_DIR/cases.json` outside a container), answers each with `run` from `solve.js`, and writes `/output/answers.json` (or `$MAKEFUN_OUTPUT_DIR/answers.json`). No dependencies, no network, no files outside this repository.

## Run it

```sh
node main.ts
```

`main.ts` reads every case from `/input/cases.json` (or `$MAKEFUN_INPUT_DIR/cases.json` outside a container), answers each with `run` from `solve.js`, and writes `/output/answers.json` (or `$MAKEFUN_OUTPUT_DIR/answers.json`).

---

<sub>Entered on [make.fun](https://make.fun/?ref=4rzbqkgp&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
