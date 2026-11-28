// Fast drop-in for makefun-diff 1.0.0: run(input) returns exactly the answer
// makefun-diff 1.0.0's diffPatch returns for { old, new }, two texts, by the
// rule in the house baseline's vendor/makefun-diff/index.js header:
//
// - Lines: a text is cut after every "\n" (the only separator; "\r" is part
//   of its line); a last line with no "\n" is a line too. Two lines are equal
//   only when they are the same code units, newline or its absence included.
// - The edit script: the common prefix of lines is kept, then the common
//   suffix of the lines left; between them Myers's greedy search from the
//   first lines, which keeps on each diagonal the path reaching furthest into
//   the old text and, when a deletion and an insertion reach the same point,
//   the deletion's, never moves past either text's end, prunes no edge
//   diagonal, and follows every run of lines equal in both as far as it goes;
//   the first path to reach both ends is the script.
// - The patch: a line "makefun-diff/1 old=N new=M hunks=H deleted=D
//   inserted=I", then per hunk "@ os ol ns nl" and one line per line it
//   covers ("=" kept, "-" deleted, "+" inserted); each run of changes lists
//   its deletions before its insertions and shows up to 3 kept lines before
//   and after it, and two runs at most 6 kept lines apart share a hunk. A
//   line that ends its text with no newline is written with one and followed
//   by a line "%". Identical texts are the first line alone.
//
// This module implements that rule from scratch, faster: lines are interned
// to small integers once (so every comparison in the search is one integer
// compare; the table is shared across a process's cases, whose lines mostly
// repeat), the greedy search keeps only the furthest-reaching x per
// diagonal per d in flat Int32Arrays (one per d, kept for backtracking), and
// the script is recovered by walking the stored V arrays back down, redoing
// each step's choice with the same rule the forward search used. No step of
// the rule is changed: same prefix/suffix trim, same diagonal order, same
// tie-break, same snakes, same patch layout.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

// The intern table, shared across a process's cases: a line's text without
// its "\n" maps to a base id; a line's id is base * 2 when it ends in "\n"
// and base * 2 + 1 when it ends its text without one, so the two are never
// equal. `lines` maps an id back to the line, for the patch output.
const internMap = new Map();
const internLines = [];

/**
 * A text's lines as interned ids.
 */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const ids = new Int32Array(parts.length);
  let count = 0;
  for (let i = 0; i < last; i++) {
    const part = parts[i];
    let base = internMap.get(part);
    if (base === undefined) {
      base = internLines.length >> 1;
      internMap.set(part, base);
      internLines.push(part + '\n', part);
    }
    ids[count++] = base << 1;
  }
  if (parts[last] !== '') {
    const part = parts[last];
    let base = internMap.get(part);
    if (base === undefined) {
      base = internLines.length >> 1;
      internMap.set(part, base);
      internLines.push(part + '\n', part);
    }
    ids[count++] = (base << 1) + 1;
  }
  return ids.subarray(0, count);
}

/**
 * The runs of the edit script of the middle slices (old lines a[ox..ox+n),
 * new lines b[oy..oy+m)): [{ kind, count }], in order, by the header's
 * rule. Positions are consumed counts: x old lines and y = x - k new lines
 * consumed, diagonal k = x - y.
 *
 * trace[d] is the furthest-reaching x per diagonal k after d edits and its
 * snake, at index k + d, -1 where no path reached that diagonal. Every
 * diagonal of a row is written before the row is read, so no row needs
 * filling: the two edge diagonals have one candidate each and are done
 * outside the loop, and the inner loop's reads are always in range.
 */
function editRuns(a, ox, n, b, oy, m) {
  // The search on an empty side is one run of the other kind: the reference
  // builds a single component of insertions (or deletions) one line per d.
  if (n === 0) return m === 0 ? [] : [{ kind: INSERT, count: m }];
  if (m === 0) return [{ kind: DELETE, count: n }];

  const trace = [];
  let v = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[ox + x] === b[oy + y]) {
    x++;
    y++;
  }
  v[0] = x;
  trace.push(v);
  if (x === n && y === m) return [{ kind: KEEP, count: x }];

  let foundD = -1;
  let foundK = 0;
  outer: for (let d = 1; d <= n + m; d++) {
    const prev = v;
    v = new Int32Array(2 * d + 1);
    // Diagonal k = -d has no deletion (its path would come from a diagonal
    // outside the previous row): the insertion alone, from prev[0].
    {
      const insPrev = prev[0];
      if (insPrev >= 0 && insPrev + d <= m) {
        let xx = insPrev;
        let yy = xx + d;
        while (xx < n && yy < m && a[ox + xx] === b[oy + yy]) {
          xx++;
          yy++;
        }
        v[0] = xx;
        if (xx === n && yy === m) {
          foundD = d;
          foundK = -d;
          break outer;
        }
      } else {
        v[0] = -1;
      }
    }
    // The inner diagonals: both candidates exist. As k steps by 2, this
    // step's insertion path is the next step's deletion path, so the
    // deletion's value is carried over and only the insertion's is read.
    // idx is the insertion path's index in prev (diagonal k + 1) and this
    // row's index for k, both k + d.
    let delPrev = prev[0];
    for (let k = -d + 2, idx = 2; k <= d - 2; k += 2, idx += 2) {
      const insPrev = prev[idx];
      // A move past the end of either text is no candidate.
      const canDel = delPrev >= 0 && delPrev < n;
      const canIns = insPrev >= 0 && insPrev - k <= m;
      if (!canDel && !canIns) {
        v[idx] = -1;
      } else {
        // The candidate further into the old text, the deletion on a tie:
        // a deletion reaches delPrev + 1 old lines, an insertion insPrev,
        // and the two agree whenever they tie, so the larger of the two
        // (with -1 for a candidate that may not move) is the choice.
        const delCand = canDel ? delPrev + 1 : -1;
        const insCand = canIns ? insPrev : -1;
        let xx = Math.max(delCand, insCand);
        let yy = xx - k;
        // Follow every run of lines equal in both as far as it goes.
        while (xx < n && yy < m && a[ox + xx] === b[oy + yy]) {
          xx++;
          yy++;
        }
        v[idx] = xx;
        if (xx === n && yy === m) {
          foundD = d;
          foundK = k;
          break outer;
        }
      }
      delPrev = insPrev;
    }
    // Diagonal k = d has no insertion: the deletion alone, from prev[2d-2].
    {
      const delPrevLast = prev[2 * d - 2];
      if (delPrevLast >= 0 && delPrevLast < n) {
        let xx = delPrevLast + 1;
        let yy = xx - d;
        while (xx < n && yy < m && a[ox + xx] === b[oy + yy]) {
          xx++;
          yy++;
        }
        v[2 * d] = xx;
        if (xx === n && yy === m) {
          foundD = d;
          foundK = d;
          break outer;
        }
      } else {
        v[2 * d] = -1;
      }
    }
    trace.push(v);
  }
  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the stored V arrays back down, redoing each step's choice with the
  // same rule, and collect the runs in reverse.
  const rev = [];
  let d = foundD;
  let k = foundK;
  let cx = n;
  while (d > 0) {
    const prev = trace[d - 1];
    const delPrev = k - 1 >= -(d - 1) ? prev[k + d - 2] : -1;
    const insPrev = k + 1 <= d - 1 ? prev[k + d] : -1;
    const canDel = delPrev >= 0 && delPrev < n;
    const canIns = insPrev >= 0 && insPrev - k <= m;
    const delCand = canDel ? delPrev + 1 : -1;
    const insCand = canIns ? insPrev : -1;
    let xEdit;
    let prevK;
    let prevX;
    let op;
    if (delCand >= insCand) {
      xEdit = delPrev + 1;
      prevK = k - 1;
      prevX = delPrev;
      op = DELETE;
    } else {
      xEdit = insPrev;
      prevK = k + 1;
      prevX = insPrev;
      op = INSERT;
    }
    const snake = cx - xEdit;
    if (snake < 0) throw new Error('makefun-diff: backtrack left the diagonal');
    if (snake > 0) rev.push({ kind: KEEP, count: snake });
    rev.push({ kind: op, count: 1 });
    cx = prevX;
    k = prevK;
    d--;
  }
  if (cx > 0) rev.push({ kind: KEEP, count: cx });
  // Reverse, merging runs of one kind.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of oldText into newText (the header). */
function diffPatch(oldText, newText) {
  const a = tokenize(oldText);
  const b = tokenize(newText);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(a, prefix, n - prefix - suffix, b, prefix, m - prefix - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, internLines[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, internLines[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, internLines[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, internLines[a[at]]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}
