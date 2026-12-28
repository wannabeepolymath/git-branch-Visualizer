import type { BranchInfo } from "./ipc";

// Last result of each read, kept for the session so switching projects or tabs
// paints the previous data at once while a fresh read runs (stale-while-revalidate).
// ponytail: unbounded Map, one entry per project/view/compare pair; add LRU if it grows.
const mem = new Map<string, unknown>();

export const cached = <T>(key: string): T | undefined => mem.get(key) as T | undefined;

export function remember<T>(key: string, value: T): T {
  mem.set(key, value);
  return value;
}

// Reuse the exact list already displayed and cached, without serializing
// thousands of branch names and commit subjects twice on each refresh.
export function rememberBranches(repoId: string, rows: BranchInfo[]): BranchInfo[] {
  const key = `branches:${repoId}`;
  const prev = cached<BranchInfo[]>(key);
  if (
    prev?.length === rows.length &&
    rows.every((b, i) => {
      const a = prev[i];
      return (
        a.name === b.name &&
        a.isCurrent === b.isCurrent &&
        a.isRemote === b.isRemote &&
        a.upstream === b.upstream &&
        a.ahead === b.ahead &&
        a.behind === b.behind &&
        a.lastCommitTime === b.lastCommitTime &&
        a.lastCommitSubject === b.lastCommitSubject
      );
    })
  ) return prev;
  return remember(key, rows);
}
