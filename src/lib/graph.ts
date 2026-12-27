// Pure lane-assignment layout for a git commit graph.
// Input: commits in `git log` order (newest first). Output: per-row lane +
// edge segments, virtualization-friendly (each row renders independently).

export interface GraphCommit {
  hash: string;
  parents: string[];
}

export interface GraphRow {
  /** Lane of this commit's node. */
  lane: number;
  /** Lanes entering from the top edge that terminate at this node (children above). */
  ins: readonly number[];
  /** Lanes leaving the node toward the bottom edge (parents below / off-window). */
  outs: readonly number[];
  /** Occupied lanes entering this row, packed 32 per word. Shared until occupancy changes. */
  active: readonly number[];
}

export interface GraphLayout {
  rows: GraphRow[];
  maxLanes: number;
  /** Lane state after the last row: what each lane waits for. Lets a longer list continue from here. */
  lanes: (string | null)[];
}

// Lane colours are theme tokens (--lane0..3 in index.css), so the rail follows the
// theme with no prop threading. Used as an SVG `style` value: var() works there.
export function laneColor(lane: number): string {
  return `var(--lane${lane % 4})`;
}

/** Only expand straight edges inside the rail. A merge can both join and
 * pass through an existing parent lane. Only incoming child edges stop here. */
export function passingLanes(row: GraphRow, limit = Infinity): number[] {
  const passes: number[] = [];
  let child = 0;
  for (let i = 0; i < row.active.length && i * 32 < limit; i++) {
    let bits = row.active[i];
    while (bits) {
      const j = i * 32 + 31 - Math.clz32(bits & -bits);
      if (j >= limit) return passes;
      if (j === row.ins[child]) child++;
      else passes.push(j);
      bits &= bits - 1;
    }
  }
  return passes;
}

/**
 * `prev` continues an earlier layout of a prefix of `commits` (the next page was
 * appended) instead of starting over: a page past 5,000 commits re-laid out the
 * whole list, 20–40 ms each (measured). The caller guarantees the prefix matches.
 */
export function layoutGraph(commits: readonly GraphCommit[], prev?: GraphLayout): GraphLayout {
  // lanes[j] = the commit hash this lane is waiting for (its next node), or null if free.
  const lanes: (string | null)[] = prev ? [...prev.lanes] : [];
  const rows: GraphRow[] = prev ? [...prev.rows] : [];
  let maxLanes = prev?.maxLanes ?? 0;

  let waiting: Map<string, number[]> | undefined;
  // One-lane edges share an immutable array across a run in the same lane.
  const singles: number[][] = [];
  const single = (j: number) => (singles[j] ??= [j]);
  const waitFor = (hash: string, j: number) => {
    if (!waiting) return;
    const group = waiting.get(hash);
    if (!group) waiting.set(hash, single(j));
    else if (group.length === 1) waiting.set(hash, [group[0], j]);
    else group.push(j);
  };
  let active = new Array<number>(Math.ceil(lanes.length / 32)).fill(0);
  for (let j = 0; j < lanes.length; j++) {
    if (lanes[j] !== null) active[j >>> 5] |= 1 << j;
  }

  let free = 0;
  const firstFree = () => {
    while (free < lanes.length && lanes[free] !== null) free++;
    return free;
  };

  let before = active;
  const assign = (j: number, hash: string | null) => {
    // Copy on occupancy changes only. A lane continuing to its next
    // commit changes the hash but leaves the shared bitmap untouched.
    if ((lanes[j] == null) !== (hash === null)) {
      if (active === before) active = active.slice();
      active[j >>> 5] ^= 1 << j;
    }
    lanes[j] = hash;
    if (hash === null) free = Math.min(free, j);
    else waitFor(hash, j);
  };

  for (let i = rows.length; i < commits.length; i++) {
    const c = commits[i];
    before = active;
    // For a handful of lanes a direct scan costs less than hashing every
    // commit. Build the index once if this page ever gets wide.
    if (!waiting && lanes.length > 8) {
      waiting = new Map();
      lanes.forEach((hash, j) => {
        if (hash !== null) waitFor(hash, j);
      });
    }
    let ins: number[];
    if (waiting) {
      ins = waiting.get(c.hash) ?? [];
      waiting.delete(c.hash);
      if (ins.length > 1) ins.sort((a, b) => a - b);
    } else {
      ins = [];
      for (let j = 0; j < lanes.length; j++) {
        if (lanes[j] === c.hash) ins.push(j);
      }
    }
    const lane = ins[0] ?? firstFree();
    for (let k = 1; k < ins.length; k++) assign(ins[k], null);

    assign(lane, c.parents[0] ?? null);
    const outs = c.parents.length === 1 ? single(lane) : c.parents.length ? [lane] : [];
    for (let pi = 1; pi < c.parents.length; pi++) {
      const p = c.parents[pi];
      // Extra parents use the leftmost waiting lane, if any.
      let j = waiting ? -1 : lanes.indexOf(p);
      const group = waiting?.get(p);
      if (group) {
        j = group[0];
        for (let k = 1; k < group.length; k++) j = Math.min(j, group[k]);
      }
      if (j === -1) {
        j = firstFree();
        assign(j, p);
      }
      if (!outs.includes(j)) outs.push(j);
    }

    maxLanes = Math.max(maxLanes, lanes.length);
    rows.push({ lane, ins, outs, active: before });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    if (active !== before) active.length = Math.ceil(lanes.length / 32);
  }

  return { rows, maxLanes, lanes };
}
