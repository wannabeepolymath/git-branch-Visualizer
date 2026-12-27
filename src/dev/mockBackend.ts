// Dev-only stand-in for the Tauri backend, so the UI can be opened in a plain
// browser (vite dev, http://localhost:1420/?theme=linen) and screenshotted
// against the design prototype. main.tsx loads it only in dev and only when the
// page isn't running inside Tauri; production builds drop it.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type {
  BranchInfo,
  CommitDetail,
  CommitInfo,
  Comparison,
  Settings,
  WorkingStatus,
  WorktreeInfo,
} from "../lib/ipc";

const now = Math.floor(Date.now() / 1000);
const ago = (m: number) => now - m * 60;

// Newest first. Lanes: main, feat/reviews, fix/rail-scroll, feat/file-history.
const commits: CommitInfo[] = [
  c("93f71ac", ["c31b8e2"], "Restore checkpoints per worktree", 4, [
    "feat/reviews",
    "origin/feat/reviews",
  ]),
  c("c31b8e2", ["ae40f78"], "Highlight commits since last review", 18),
  c("8ab219e", ["8a84188"], "Preserve scroll when reordering projects", 32, ["fix/rail-scroll"]),
  c("ae40f78", ["dd9ad38"], "Add the review panel to history", 47, ["origin/feat/reviews"]),
  c("4e99734", ["7eab97d"], "Release Branch Visualizer 1.4.0", 60, [
    "main",
    "origin/main",
    "tag: v1.4.0",
  ]),
  c("74b6c55", ["d85e6ad"], "Follow renames in file history", 120, ["feat/file-history"]),
  c("8a84188", ["7eab97d"], "Pin and reorder projects in the rail", 180),
  c("dd9ad38", ["7eab97d"], "Save branch review checkpoints", 240),
  c("7eab97d", ["613ea21"], "Add the project rail to the top bar", 300),
  c("d85e6ad", ["613ea21"], "Show files touched by a commit", 360),
  c("613ea21", ["5b7d2e0", "1f0c9aa"], "Merge branch 'fix/watch-events'", 1440),
  c("1f0c9aa", ["5b7d2e0"], "Ignore lock files in the watcher", 1500, ["fix/watch-events"]),
  c("5b7d2e0", ["0c1d2e3"], "Hide filtered rows in the graph", 2880),
  c("0c1d2e3", [], "Initial commit", 10080),
];
function c(
  h: string,
  parents: string[],
  subject: string,
  mins: number,
  refs: string[] = [],
): CommitInfo {
  return {
    hash: h.padEnd(40, "0"),
    parents: parents.map((p) => p.padEnd(40, "0")),
    subject,
    timestamp: ago(mins),
    refs,
  };
}

const branches: BranchInfo[] = [
  b("feat/reviews", true, "origin/feat/reviews", 2, 0, 4, "Restore checkpoints per worktree"),
  b("main", false, "origin/main", 0, 0, 60, "Release Branch Visualizer 1.4.0"),
  b("fix/rail-scroll", false, null, 0, 0, 32, "Preserve scroll when reordering projects"),
  b(
    "feat/file-history",
    false,
    "origin/feat/file-history",
    1,
    0,
    120,
    "Follow renames in file history",
  ),
  b("fix/watch-events", false, null, 0, 0, 1500, "Ignore lock files in the watcher"),
  b("origin/main", false, null, 0, 0, 60, "Release Branch Visualizer 1.4.0", true),
  b("origin/feat/reviews", false, null, 0, 0, 47, "Add the review panel to history", true),
  b("origin/feat/file-history", false, null, 0, 0, 120, "Follow renames in file history", true),
];
function b(
  name: string,
  cur: boolean,
  up: string | null,
  ahead: number,
  behind: number,
  mins: number,
  subj: string,
  remote = false,
): BranchInfo {
  return {
    name,
    isCurrent: cur,
    isRemote: remote,
    upstream: up,
    ahead,
    behind,
    lastCommitTime: ago(mins),
    lastCommitSubject: subj,
  };
}

const repos = [
  { id: "bv", name: "branch-visualizer", path: "/Users/me/code/branch-visualizer" },
  { id: "t3", name: "t3-code", path: "/Users/me/code/t3-code" },
  { id: "b2", name: "brain-v2", path: "/Users/me/code/brain-v2" },
  { id: "cb", name: "cardboard", path: "/Users/me/code/cardboard" },
];

const params = new URLSearchParams(location.search);
let settings: Settings = {
  repos,
  activeRepoId: "bv",
  shortcut: "Alt+Shift+G",
  launchAtLogin: false,
  theme: params.get("theme") ?? "ink",
  commitsPerPage: 200,
  showRemoteBranches: true,
  confirmActions: false,
  openTargets: [{ id: "code", name: "VS Code", command: "code {path}" }],
  defaultOpenTarget: "code",
  windowMode: "popover",
  hiddenRepoIds: [],
};

const worktrees = (id: string): WorktreeInfo[] => {
  const root = repos.find((r) => r.id === id)!.path;
  const w = (path: string, branch: string | null, isMain = false, dirty = false): WorktreeInfo => ({
    path,
    branch,
    head: "93f71ac".padEnd(40, "0"),
    isMain,
    dirty,
    locked: false,
    prunable: false,
  });
  if (id === "bv")
    return [
      w(root, "feat/reviews", true, true),
      w(`${root}-fix-rail-scroll`, "fix/rail-scroll"),
      w(`${root}-file-history`, "feat/file-history", false, true),
    ];
  return [w(root, "main", true, id === "cb"), w(`${root}-feat-search`, "feat/search")];
};

const status: WorkingStatus = {
  staged: [
    { status: "M", path: "src/lib/review.ts" },
    { status: "A", path: "src/lib/review.test.ts" },
  ],
  unstaged: [
    { status: "M", path: "src/components/CommitGraph.tsx" },
    { status: "M", path: "src/App.tsx" },
    { status: "?", path: "notes.md" },
  ],
};

const DIFF = `diff --git a/src/lib/review.ts b/src/lib/review.ts
index 3b18e47..9a1c2f0 100644
--- a/src/lib/review.ts
+++ b/src/lib/review.ts
@@ -34,4 +34,8 @@ export function restore(branch: string, tree: string) {
   const id = key(branch, tree);
-  return store.get(id);
+  const point = store.get(id);
+  if (!point || point.branch !== branch) {
+    return undefined;
+  }
+  return point;
 }
@@ -58,3 +58,4 @@ export function clearReview(ref: Ref) {
-  store.delete(ref.branch);
+  const id = key(ref.branch, ref.worktree);
+  store.delete(id);
 }`;

const detail = (hash: string): CommitDetail => {
  const ci = commits.find((x) => x.hash === hash) ?? commits[0];
  return {
    ...ci,
    authorName: "Daksh",
    authorEmail: "daksh@example.com",
    body: "Keep reviews separate when two worktrees share a branch name. Return to the last reviewed commit on switch.",
    files: [
      { status: "M", path: "src/lib/review.ts" },
      { status: "A", path: "src/lib/review.test.ts" },
      { status: "M", path: "src/App.tsx" },
    ],
  };
};

const comparison: Comparison = {
  ahead: commits.slice(0, 2).concat(commits[3]),
  behind: [commits[4]],
  aheadTotal: 3,
  behindTotal: 1,
  files: [
    { status: "M", path: "src/lib/review.ts", additions: 7, deletions: 3 },
    { status: "A", path: "src/lib/review.test.ts", additions: 8, deletions: 0 },
    { status: "M", path: "src/App.tsx", additions: 4, deletions: 2 },
    { status: "R", path: "src/components/ReviewPanel.tsx", additions: 12, deletions: 5 },
  ],
};

if (params.get("reviews") !== "0") {
  localStorage.setItem(
    "bv.reviews",
    JSON.stringify({
      bv: { "feat/reviews": { hash: commits[3].hash, at: Date.now() - 86_400_000 } },
    }),
  );
}

mockWindows("main");
mockIPC(
  (cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get_settings":
        return settings;
      case "update_settings":
        settings = a.settings as Settings;
        return settings;
      case "reorder_repos": {
        const ids = a.repoIds as string[];
        const rank = (id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length);
        settings = {
          ...settings,
          repos: [...settings.repos].sort((x, y) => rank(x.id) - rank(y.id)),
        };
        return settings;
      }
      case "remove_repo": {
        const left = settings.repos.filter((r) => r.id !== a.repoId);
        const activeRepoId =
          settings.activeRepoId === a.repoId ? (left[0]?.id ?? null) : settings.activeRepoId;
        settings = { ...settings, repos: left, activeRepoId };
        return settings;
      }
      case "outgoing_commits":
        // feat/reviews is 2 ahead of origin/feat/reviews: its two newest commits.
        return a.repoId === "bv" && a.branch === "feat/reviews"
          ? commits.slice(0, 2).map((x) => x.hash)
          : [];
      case "set_active_repo":
        settings = { ...settings, activeRepoId: a.repoId as string };
        return settings;
      case "get_platform_info":
        return { platform: "macos", shortcutSupported: true, canSelfUpdate: false };
      case "repo_stat": {
        const counts = a.repoId === "bv"
          ? { dirty: 5, ahead: 2, behind: 0 }
          : { dirty: 0, ahead: 0, behind: a.repoId === "b2" ? 3 : 0 };
        const files = a.repoId === "bv" ? status : { staged: [], unstaged: [] };
        return a.includeStatus ? { ...counts, status: files } : counts;
      }
      case "get_branches":
        return a.repoId === "bv"
          ? branches
          : [b("main", true, "origin/main", 0, a.repoId === "b2" ? 3 : 0, 90, "Init")];
      case "get_worktrees":
        return worktrees(a.repoId as string);
      case "get_log":
        return (a.skip as number) > 0 ? [] : commits;
      case "get_commit":
        return detail(a.hash as string);
      case "get_status":
        return a.repoId === "bv" ? status : { staged: [], unstaged: [] };
      case "diff_file":
      case "diff_commit_file":
      case "diff_range_file":
        return DIFF;
      case "compare_refs":
        return comparison;
      case "review_states":
        return (a.items as [string, string][]).map(([cp, br]) => ({
          tip: commits[0].hash,
          new: cp === br ? 0 : 3,
          rewritten: false,
        }));
      case "commit_changes":
        return "1a2b3c4";
      case "add_worktree":
        return `/Users/me/code/branch-visualizer-${String(a.branch).replace(/\//g, "-")}`;
      case "fetch_repo":
      case "pull_repo":
        return false;
      case "plugin:event|listen":
        return 1;
      default:
        return null;
    }
  },
  { shouldMockEvents: true },
);
