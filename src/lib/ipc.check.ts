// Run in Bun with a fake Tauri bridge. No desktop window or Git processes.
import { mockIPC } from "@tauri-apps/api/mocks";
import { rememberBranches } from "./cache";
import { getBranches, getLog, getRepoStat, getStatus, type CommitInfo } from "./ipc";

Object.assign(globalThis, { window: {} });
const calls: string[] = [];
const hints: unknown[] = [];
let finish!: () => void;
const pending = new Promise<void>((resolve) => (finish = resolve));
mockIPC((command, args) => {
  calls.push(command);
  if (command === "get_log") hints.push((args as { linearHint: boolean }).linearHint);
  return pending;
});

function check(value: boolean, message: string) {
  if (!value) throw new Error(message);
}

const main = {
  name: "main", isCurrent: true, isRemote: false, upstream: "origin/main",
  ahead: 1, behind: 0, lastCommitTime: 1710000000, lastCommitSubject: "Initial version",
};
const saved = rememberBranches("app", [main]);
check(rememberBranches("app", [{ ...main }]) === saved, "reuse unchanged branches");
check(rememberBranches("other", [{ ...main }]) !== saved, "separate project caches");
for (const field of Object.keys(main) as (keyof typeof main)[]) {
  const v = main[field];
  const changed = { ...main, [field]: typeof v === "boolean" ? !v : typeof v === "number" ? v + 1 : v + "2" };
  check(rememberBranches("app", [changed])[0] === changed, `changed branch ${field}`);
  rememberBranches("app", saved);
}
check(!rememberBranches("app", []).length, "deleted final branch");

const branches = getBranches("app");
const status = getStatus("app", "work");
check(branches === getBranches("app"), "App and Worktrees must share the branch read");
check(status === getStatus("app", "work"), "Changes and App must share the status read");
check(branches !== getBranches("other"), "projects are separate");
check(status !== getStatus("app", "other"), "worktrees are separate");
check(calls.length === 4, "one Git request per command and target");
await Promise.resolve();
check(branches !== getBranches("app"), "a refresh must not join an older in-flight read");
check(status !== getStatus("app", "work"), "a later status read must be fresh");
finish();

const commit = (hash: string, ...parents: string[]): CommitInfo =>
  ({ hash, parents, refs: [], timestamp: 1, subject: hash });
const page = [commit("c", "b"), commit("b", "a")];
const refs = ["main"];
await getLog("app", refs, 0, 2, "", page);
await getLog("app", refs, 0, 2);
await getLog("app", [], 0, 2, "", page);
await getLog("app", refs, 2, 2, "", page);
await getLog("app", refs, 0, 2, "text", page);
await getLog("app", refs, 0, 3, "", page);
await getLog("app", refs, 0, 2, "", [commit("m", "b", "a"), page[1]]);
check(hints.length === 7 && hints.every((h, i) => h === (i === 0)), "linear history eligibility");

const counts = { dirty: 1, ahead: 2, behind: 0 };
const files = { staged: [], unstaged: [{ status: "?", path: "new" }] };
const scans: string[] = [];
mockIPC((cmd, args) => {
  const { repoId, includeStatus } = args as { repoId: string; includeStatus?: boolean };
  scans.push(`${repoId}/${cmd}${includeStatus ? "+files" : ""}`);
  if (cmd === "get_status") return files;
  if (repoId === "broken") throw new Error("branch lookup failed");
  return includeStatus ? { ...counts, status: files } : counts;
});
for (const railFirst of [true, false]) {
  scans.length = 0;
  const [stat, status] = railFirst
    ? await Promise.all([getRepoStat("app"), getStatus("app")])
    : await Promise.all([getStatus("app"), getRepoStat("app")]).then(([s, r]) => [r, s] as const);
  check(scans.join() === "app/repo_stat+files", "one main checkout scan in either order");
  check(JSON.stringify(stat) === JSON.stringify(counts), "rail must not retain file lists");
  check(status.unstaged[0].path === "new", "status consumer gets the files");
}
scans.length = 0;
await Promise.all([getRepoStat("app"), getStatus("app", "linked"), getStatus("other")]);
check(scans.sort().join() === "app/get_status,app/repo_stat,other/get_status", "separate targets");
const [rail, fallback] = await Promise.allSettled([getRepoStat("broken"), getStatus("broken")]);
check(rail.status === "rejected" && fallback.status === "fulfilled", "branch failure leaves files usable");
console.log("ipc.check: all assertions passed");
