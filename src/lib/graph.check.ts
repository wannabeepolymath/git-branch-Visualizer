// Plain runnable checks for the lane layout. Run: bun src/lib/graph.check.ts
import { layoutGraph, passingLanes, type GraphCommit } from "./graph";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  assert(a === e, `${msg} — expected ${e}, got ${a}`);
}
const c = (hash: string, ...parents: string[]): GraphCommit => ({ hash, parents });

// 1. Linear chain stays in lane 0.
{
  const { rows, maxLanes } = layoutGraph([c("c3", "c2"), c("c2", "c1"), c("c1")]);
  assert(rows.every((r) => r.lane === 0), "linear: every commit in lane 0");
  assert(rows.every((r) => passingLanes(r).length === 0), "linear: no pass-through lanes");
  eq(rows[0].ins, [], "linear: tip has no incoming edges");
  eq(rows[2].outs, [], "linear: root has no outgoing edges");
  eq(maxLanes, 1, "linear: one lane total");
}

// 2. Merge commit connects both parent lanes.
{
  const { rows, maxLanes } = layoutGraph([c("m", "a", "b"), c("a", "base"), c("b", "base"), c("base")]);
  eq(rows[0].lane, 0, "merge: merge commit in lane 0");
  eq(rows[0].outs, [0, 1], "merge: edges to both parent lanes");
  eq(passingLanes(rows[1]), [1], "merge: second-parent lane passes through row of first parent");
  eq(rows[2].lane, 1, "merge: second parent sits in lane 1");
  eq(rows[3].ins, [0, 1], "merge: base receives both lanes (fork point)");
  eq(rows[3].lane, 0, "merge: base collapses to lane 0");
  eq(maxLanes, 2, "merge: two lanes total");
}

// 3. Fork frees a lane, later tip reuses the freed slot (including a mid-array hole).
{
  // t is an octopus merge (3 parents) -> lanes 0,1,2. x roots -> frees lane 1.
  // New tip w must reuse the freed lane 1, not open lane 3.
  const { rows, maxLanes } = layoutGraph([
    c("t", "a", "x", "y"),
    c("x"),
    c("w", "y"),
    c("y"),
    c("a"),
  ]);
  eq(rows[0].outs, [0, 1, 2], "fork: octopus merge fans out to 3 lanes");
  eq(rows[1].lane, 1, "fork: x sits in lane 1");
  eq(rows[1].outs, [], "fork: x is a root, lane 1 freed");
  eq(rows[2].lane, 1, "fork: new tip w reuses freed lane 1");
  eq(rows[3].ins, [1, 2], "fork: y receives converging edges from lanes 1 and 2");
  eq(rows[3].lane, 1, "fork: y collapses to leftmost waiting lane");
  eq(maxLanes, 3, "fork: never more than 3 lanes");

  // Simple two-tips-one-base fork: second tip opens lane 1, base reclaims it.
  const g2 = layoutGraph([c("d", "b"), c("e", "b"), c("b", "a"), c("f", "a"), c("a")]);
  eq(g2.rows[1].lane, 1, "fork: second tip opens lane 1");
  eq(g2.rows[2].ins, [0, 1], "fork: base joins both children");
  eq(g2.rows[3].lane, 1, "fork: tip f reuses lane 1 freed by b");
}

// 4. Parent outside the loaded window -> dangling edge runs off the bottom.
{
  const { rows, maxLanes } = layoutGraph([c("m", "a", "zzz-not-loaded"), c("a")]);
  eq(rows[0].outs, [0, 1], "dangling: merge edge opens lane 1 for off-window parent");
  eq(passingLanes(rows[1]), [1], "dangling: lane 1 still passes through the last loaded row");
  eq(rows[1].outs, [], "dangling: a is a root");
  eq(maxLanes, 2, "dangling: two lanes");
}

// 5. Continuing from a prefix's layout gives exactly the from-scratch layout.
{
  const all = [
    c("t", "a", "x", "y"), c("x"), c("w", "y"), c("m", "a", "zzz"), c("y", "a"), c("a", "b"), c("b"),
  ];
  const full = layoutGraph(all);
  for (let cut = 0; cut <= all.length; cut++) {
    const head = layoutGraph(all.slice(0, cut));
    eq(layoutGraph(all, head), full, `incremental: continuing after ${cut} rows matches`);
    eq(head.rows.length, cut, `incremental: prefix layout is left untouched (${cut})`);
  }
}

// 6. A narrow rail hides straight edges without losing them on resize. Exercise
// both sides of word boundaries and the first page with a fully empty word.
{
  const tips = Array.from({ length: 66 }, (_, j) => c(`tip${j}`, `p${j}`));
  const all = [...tips, c("p31", "next", "p64"), c("p32", "next"), c("next", "a", "b")];
  const { rows } = layoutGraph(all);
  const merge = rows[66];
  eq(passingLanes(merge, 8), [0, 1, 2, 3, 4, 5, 6, 7], "clip: first eight only");
  eq(passingLanes(merge).slice(29, 33), [29, 30, 32, 33], "clip: exclude child at bit 31");
  eq(passingLanes(merge).slice(-3), [63, 64, 65], "resize: joined lane still passes through");
  eq(merge.outs, [31, 64], "merge: edge crosses clip boundary");
  eq(rows[68].ins, [31, 32], "join across words");
  eq(rows[68].outs, [31, 32], "reuse lane freed on same row");
  assert(!passingLanes(rows[68]).includes(32), "reused child lane cannot pass through");
  const gap = [...tips, ...tips.slice(0, 32).map((_, j) => c(`p${j}`))];
  eq(layoutGraph([...gap, c("p64")], layoutGraph(gap)), layoutGraph([...gap, c("p64")]), "empty word");
}

// 7. Children reach the same parent in reverse lane order. Merges reuse
// the leftmost waiting lane and don't duplicate a repeated parent.
{
  const all = [c("a", "x"), c("b", "base"), c("x", "base"), c("m", "end", "base", "base"), c("base")];
  const prefix = layoutGraph(all.slice(0, 3));
  const snapshot = JSON.stringify(prefix);
  const full = layoutGraph(all);
  eq(full.rows[3].outs, [2, 0], "merge reuses leftmost matching parent");
  eq(full.rows[4].ins, [0, 1], "children are sorted by lane");
  eq(layoutGraph(all, prefix), full, "page boundary preserves parent order");
  eq(JSON.stringify(prefix), snapshot, "continuation cannot mutate earlier rows");
}

console.log("graph.check: all assertions passed");
