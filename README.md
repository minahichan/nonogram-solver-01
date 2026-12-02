[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/minahichan/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/minahichan/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# nonogram-solver-01

A nonogram solver for the make.fun bounty
[nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202).
One program, `main.ts`, answers all 10 instances in a single run
(`node /bot/main.ts`), reading `/input/<id>/puzzle.txt` and writing
`/output/<id>/solution.txt`.

## How it works

- **Exact line solving.** Each row and column is solved exactly with a
  forward/backward placement DP: a cell is set only when every placement of
  the line's blocks consistent with the known cells agrees on it.
- **Propagation.** Lines are re-solved to a fixed point, tracking only the
  dirty rows and columns.
- **Probing.** At the root of each puzzle, every unknown cell is tried both
  ways; a value that contradicts is ruled out, and cells both trials agree
  on are kept.
- **Search.** Depth-first search branching on the first unknown cell of the
  line with the fewest unknowns, filled first. Everything is budgeted by
  counted work (line solves and search nodes), never by the wall clock, so
  two runs write byte-identical output.

## Practice set

| instance | size | result |
|----------|------|--------|
| i001 | 22x17 | solved |
| i002 | 23x20 | solved |
| i003 | 30x24 | solved |
| i004 | 26x21 | solved |
| i005 | 44x43 | solved |
| i006 | 49x40 | solved |
| i007 | 61x66 | unsolved |
| i008 | 60x67 | unsolved |
| i009 | 65x69 | unsolved |
| i010 | 65x68 | unsolved |

Practice score **600,000** (6 of 10 instances), against the house baseline
line-guess 1.0.0 at **200,000** (2 of 10). One run takes about 25 seconds
of the 60-second wall budget, and two runs produce byte-identical output.
The four unsolved instances are the 60-to-70-a-side puzzles: line solving
settles almost nothing on them, and the counted search budget runs out
before the tree is exhausted.

## License

MIT. See [LICENSE](LICENSE).
