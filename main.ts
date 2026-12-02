// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// One program answers all 10 instances in a single run.
// Method: exact line solving by forward/backward placement DP, propagated to a
// fixed point, plus probing (trial both values of an unknown cell) and
// depth-first search branching on the most constrained line's first unknown
// cell. Everything is budgeted by counted work, never by the wall clock, so
// two runs write byte-identical output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budgets (counted line solves / search nodes), shared across the set.
const GLOBAL_NODE_BUDGET = 24000;
const PER_INSTANCE_NODE_BUDGET = 4000;
const PROBE_TRIALS_PER_NODE = 30000;
// Probing is expensive: only probe at the root node of each puzzle, where one
// pass can settle many cells; deeper nodes branch instead.
const PROBE_ONLY_ROOT = true;

let nodesUsed = 0;

// ---------- puzzle parsing ----------
function parsePuzzle(text) {
  const lines = text.split('\n');
  const [w, h] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (s) => {
    s = (s ?? '').trim();
    if (s === '' || s === '0') return [];
    return s.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let y = 0; y < h; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < w; x++) cols.push(clue(lines[1 + h + x]));
  return { width: w, height: h, rows, cols };
}

// ---------- exact line solving ----------
// Solve one line against its clue. `line` holds UNKNOWN/FILLED/EMPTY cells.
// Writes the forced value of every cell into `out` (UNKNOWN where both values
// stay possible) and returns false when no placement fits the known cells.
// Forward table: fwd[j][i] = blocks 0..j-1 fit inside cells [0, i).
// Backward table: bwd[j][i] = blocks j..k-1 fit inside cells [i, L).
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  // Prefix counts of known EMPTY / FILLED cells, for O(1) range tests.
  const emptyBefore = new Int32Array(L + 1);
  const filledBefore = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;

  const W = L + 1;
  const fwd = new Uint8Array((k + 1) * W);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W + L] !== 1) return false;

  const W2 = L + 2;
  const bwd = new Uint8Array((k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  // A cell can be empty when some split of the blocks leaves it out.
  const canEmpty = new Uint8Array(L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  // A cell can be filled when some block covers it in a feasible placement.
  const fillMark = new Int32Array(L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0
        ? fwd[s] === 1
        : s >= 1 && line[s - 1] !== FILLED && fwd[j * W + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1
        ? bwd[k * W2 + e] === 1
        : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const canFill = run > 0;
    const canEmp = canEmpty[c] === 1;
    if (!canFill && !canEmp) return false;
    out[c] = canFill && canEmp ? UNKNOWN : canFill ? FILLED : EMPTY;
  }
  return true;
}

// ---------- propagation to a fixed point ----------
// `grid` is changed in place. dirtyRows/dirtyCols mark lines to (re)check.
// Returns 'solved' | 'stuck' | 'contradiction'. Counts line solves in work.
function propagate(puzzle, grid, dirtyRows, dirtyCols, work) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!dirtyRows[y]) continue;
      dirtyRows[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      work.count++;
      if (!solveLine(rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          dirtyCols[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!dirtyCols[x]) continue;
      dirtyCols[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      work.count++;
      if (!solveLine(colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          dirtyRows[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return 'stuck';
  }
  return 'solved';
}

function allDirty(puzzle) {
  return {
    rows: new Uint8Array(puzzle.height).fill(1),
    cols: new Uint8Array(puzzle.width).fill(1),
  };
}

function singleDirty(puzzle, cell) {
  const rows = new Uint8Array(puzzle.height);
  const cols = new Uint8Array(puzzle.width);
  rows[(cell / puzzle.width) | 0] = 1;
  cols[cell % puzzle.width] = 1;
  return { rows, cols };
}

// The first unknown cell of the line (row or column) with the fewest unknowns.
function branchChoice(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return { kind: 'cell', cell: best };
}

// Trial: copy the grid, set one cell, propagate. Returns the status and,
// on 'solved' or 'stuck', the resulting grid.
function trial(puzzle, grid, cell, value, work) {
  const g = grid.slice();
  g[cell] = value;
  const d = singleDirty(puzzle, cell);
  const status = propagate(puzzle, g, d.rows, d.cols, work);
  return { grid: g, status };
}

// ---------- probing ----------
// At a stalled grid, try both values of unknown cells; a value that
// contradicts is ruled out, cells both trials agree on are kept. Returns
// 'solved' (grid now holds a solution), 'stuck', or 'contradiction'.
// Probing is bounded by a trial count so the work budget stays deterministic.
function probe(puzzle, grid, work, trialBudget) {
  let trials = 0;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (trials + 2 > trialBudget) return 'stuck';
      trials += 2;
      const a = trial(puzzle, grid, cell, FILLED, work);
      if (a.status === 'solved') {
        grid.set(a.grid);
        return 'solved';
      }
      const b = trial(puzzle, grid, cell, EMPTY, work);
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return 'solved';
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return 'contradiction';
      }
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          const d = allDirty(puzzle);
          const s = propagate(puzzle, grid, d.rows, d.cols, work);
          if (s !== 'stuck') return s;
        }
      }
      if (changed) moved = true;
    }
  }
  return 'stuck';
}

// ---------- search ----------
// Iterative depth-first search. Returns a solved grid, or the best partial
// grid found when the node budget runs out.
function countUnknownGrid(g) {
  let n = 0;
  for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) n++;
  return n;
}

function solvePuzzle(puzzle) {
  const work = { count: 0 };
  const root = new Int8Array(puzzle.width * puzzle.height);
  const d0 = allDirty(puzzle);
  const first = propagate(puzzle, root, d0.rows, d0.cols, work);
  if (first === 'solved') return { grid: root, solved: true };
  if (first === 'contradiction') return { grid: root, solved: false };

  let best = root;
  let bestUnknown = countUnknownGrid(root);

  // Stack of grids to explore, each tagged with how it was branched so only
  // the affected lines need re-checking; the first branch pops first.
  const stack = [{ grid: root, branch: { kind: 'root' } }];
  let nodes = 0;
  const nodeCap = Math.min(
    PER_INSTANCE_NODE_BUDGET,
    Math.max(0, GLOBAL_NODE_BUDGET - nodesUsed),
  );
  while (stack.length > 0) {
    if (nodes >= nodeCap) break;
    const { grid, branch } = stack.pop();
    nodes++;
    const u = countUnknownGrid(grid);
    if (u < bestUnknown) {
      bestUnknown = u;
      best = grid;
    }
    const d = branch.kind === 'root'
      ? allDirty(puzzle)
      : singleDirty(puzzle, branch.cell);
    const status = propagate(puzzle, grid, d.rows, d.cols, work);
    if (status === 'solved') {
      nodesUsed += nodes;
      return { grid, solved: true };
    }
    if (status === 'contradiction') continue;
    // Stalled: probe once at the root before branching; probing often
    // finishes the puzzle, but it is too costly to repeat at every node.
    if (nodes === 1 || !PROBE_ONLY_ROOT) {
      const probed = probe(puzzle, grid, work, PROBE_TRIALS_PER_NODE);
      if (probed === 'solved') {
        nodesUsed += nodes;
        return { grid, solved: true };
      }
      if (probed === 'contradiction') continue;
    }
    const choice = branchChoice(puzzle, grid);
    if (choice.cell < 0) continue;
    const gEmpty = grid.slice();
    gEmpty[choice.cell] = EMPTY;
    const gFilled = grid.slice();
    gFilled[choice.cell] = FILLED;
    stack.push({ grid: gEmpty, branch: { kind: 'cell', cell: choice.cell } });
    stack.push({ grid: gFilled, branch: { kind: 'cell', cell: choice.cell } });
  }
  nodesUsed += nodes;
  return { grid: best, solved: false };
}

// ---------- driver ----------
function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(puzzle);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
