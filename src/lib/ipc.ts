// Typed wrappers around the Tauri IPC contract. All commands may reject with a
// string error — callers surface it via the toast.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export interface RepoInfo {
  id: string;
  name: string;
  path: string;
}

export interface BranchInfo {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  lastCommitTime: number; // unix secs
  lastCommitSubject: string;
}

// No author here: the list never shows it (CommitDetail has it).
export interface CommitInfo {
  hash: string;
  parents: string[];
  subject: string;
  timestamp: number;
  refs: string[]; // "main", "origin/main", "tag:v1.0"
}

export interface FileChange {
  status: string;
  path: string;
}

export type CommitDetail = CommitInfo & {
  authorName: string;
  authorEmail: string;
  body: string;
  files: FileChange[];
};

/** A file in a comparison; null counts = binary. */
export interface FileStat extends FileChange {
  additions: number | null;
  deletions: number | null;
}

/** `head` against `base`, PR-style (see git::compare). Lists stop at 300; totals are exact. */
export interface Comparison {
  ahead: CommitInfo[];
  behind: CommitInfo[];
  aheadTotal: number;
  behindTotal: number;
  files: FileStat[];
}

export interface WorkingStatus {
  staged: FileChange[];
  unstaged: FileChange[]; // untracked files appear here with status "?"
}

export interface WorktreeInfo {
  path: string;
  branch: string | null; // null = detached HEAD (or bare main)
  head: string; // full SHA; shorten for detached display
  isMain: boolean;
  dirty: boolean;
  locked: boolean;
  prunable: boolean;
}

/** Visual identity. Each is a complete, self-contained look (see index.css). */
export type ThemeName = "ink" | "dusk" | "forest" | "ember" | "contrast" | "linen" | "frost";
export const THEME_NAMES: ThemeName[] = [
  "ink",
  "dusk",
  "forest",
  "ember",
  "contrast",
  "linen",
  "frost",
];

// Themes from earlier versions, mapped to their nearest replacement.
const RETIRED_THEMES: Record<string, ThemeName> = {
  midnight: "ink",
  obsidian: "ink",
  onyx: "contrast",
  carbon: "ember",
  terminal: "forest",
  paper: "linen",
  light: "linen",
};

/** Map any stored value (incl. retired themes and "system"/"dark") to a real theme. */
export function normalizeTheme(t: string): ThemeName {
  if (THEME_NAMES.includes(t as ThemeName)) return t as ThemeName;
  return RETIRED_THEMES[t] ?? "ink";
}

/** How the window presents itself. Only offered on Linux (see SettingsView). */
export type WindowMode = "popover" | "window";

/** A configurable "open worktree with…" action. `command` holds a {path} token. */
export interface OpenTarget {
  id: string;
  name: string;
  command: string;
}

export interface Settings {
  repos: RepoInfo[];
  activeRepoId: string | null;
  shortcut: string;
  launchAtLogin: boolean;
  theme: string; // one of ThemeName; normalizeTheme() guards legacy values
  commitsPerPage: number;
  showRemoteBranches: boolean;
  confirmActions: boolean;
  openTargets: OpenTarget[];
  defaultOpenTarget: string | null; // OpenTarget id used by the one-click ↗
  windowMode: WindowMode; // defaults: popover on macOS, window on Linux
  hiddenRepoIds: string[]; // unpinned from the header's project rail
}

/**
 * Derived from the host, never persisted — it lives outside `Settings` because
 * that struct is the `update_settings` round-trip payload and would echo any
 * read-only field back into settings.json. Neither value changes while the app
 * runs, so fetch it once at startup.
 */
export interface PlatformInfo {
  platform: "macos" | "linux";
  shortcutSupported: boolean; // false under Wayland: global-hotkey is X11-only
  /** False for deb/rpm: Linux updater artifacts are AppImage-only, so those
   *  installs would be served bytes their installer rejects. */
  canSelfUpdate: boolean;
}

export const getSettings = (): Promise<Settings> => invoke("get_settings");

export const getPlatformInfo = (): Promise<PlatformInfo> => invoke("get_platform_info");

/** Re-anchor the popover window under the tray icon. */
export const recenterWindow = (): Promise<void> => invoke("recenter_window");

/** Quit the app entirely (menu-bar apps have no other quit affordance). */
export const quitApp = (): Promise<void> => invoke("quit");

export const updateSettings = (settings: Settings): Promise<Settings> =>
  invoke("update_settings", { settings });

export const pickRepoFolder = (): Promise<string | null> => invoke("pick_repo_folder");

export const addRepo = (path: string): Promise<RepoInfo> => invoke("add_repo", { path });

/** Resolves to the updated settings. */
export const removeRepo = (repoId: string): Promise<Settings> => invoke("remove_repo", { repoId });

/** Rail order: listed ids first, in order. Resolves to the updated settings. */
export const reorderRepos = (repoIds: string[]): Promise<Settings> =>
  invoke("reorder_repos", { repoIds });

/** Resolves to the updated settings. */
export const setActiveRepo = (repoId: string): Promise<Settings> =>
  invoke("set_active_repo", { repoId });

export interface RepoStat {
  dirty: number; // changed paths in the main worktree
  behind: number; // current branch vs its upstream
  ahead: number;
}

// Header and App mount in the same effect flush. Give either one until
// the next microtask to join, without retaining file lists in rail state.
type RailRead = RepoStat & { status?: WorkingStatus };
type Scan = { files: boolean; rail?: Promise<RailRead> };
const scans = new Map<string, Scan>();
function mainScan(repoId: string): Scan {
  const scan = scans.get(repoId);
  if (scan) return scan;
  const next = { files: false };
  scans.set(repoId, next);
  queueMicrotask(() => scans.delete(repoId));
  return next;
}

export async function getRepoStat(repoId: string): Promise<RepoStat> {
  const scan = mainScan(repoId);
  scan.rail ??= Promise.resolve().then(() =>
    invoke<RailRead>("repo_stat", { repoId, includeStatus: scan.files }),
  );
  const { dirty, ahead, behind } = await scan.rail;
  return { dirty, ahead, behind };
}

// App and the active tab can request the same data in one React effect
// flush. Forget the promise before the next refresh, even if Git is still busy.
function shareRead<A extends (string | undefined)[], T>(read: (...args: A) => Promise<T>) {
  const pending = new Map<string, Promise<T>>();
  return (...args: A) => {
    const key = JSON.stringify(args);
    const existing = pending.get(key);
    if (existing) return existing;
    const result = read(...args);
    pending.set(key, result);
    queueMicrotask(() => pending.delete(key));
    return result;
  };
}

export const getBranches = shareRead((repoId: string): Promise<BranchInfo[]> =>
  invoke("get_branches", { repoId }),
);

// Only the Worktrees tab requests per-checkout status. Keep the unchecked
// dirty flag out of navigation's type so it can't be mistaken for "clean".
export type WorktreeMetadata = Omit<WorktreeInfo, "dirty">;
export const getWorktreeMetadata = (repoId: string): Promise<WorktreeMetadata[]> =>
  invoke("get_worktrees", { repoId, metadataOnly: true });

export const getWorktrees = (repoId: string): Promise<WorktreeInfo[]> =>
  invoke("get_worktrees", { repoId });

/** Open a worktree dir with the given configured target (editor/terminal/…). */
export const openWorktree = (
  repoId: string,
  worktreePath: string,
  targetId: string,
): Promise<void> => invoke("open_worktree", { repoId, worktreePath, targetId });

// Request order for get_log. The backend runs requests in parallel and kills a
// search once a newer request for something else arrives; this tells it which is
// newer. Time-based so it keeps increasing across a webview reload.
let logSeq = 0;

export const getLog = (
  repoId: string,
  refs: string[], // empty = all branches/remotes/tags
  skip: number,
  limit: number,
  query = "", // message text, or a ≥7-char hash prefix
  previous?: readonly CommitInfo[],
): Promise<CommitInfo[]> => {
  logSeq = Math.max(Date.now(), logSeq + 1);
  // Don't speculate on a cold or merge-heavy page. Git validates the new
  // rows independently, so this hint never substitutes for a fresh read.
  const linearHint =
    refs.length === 1 && !query && skip === 0 && previous?.length === limit &&
    previous.every((c, i) => i === limit - 1 || c.parents.length === 1);
  return invoke("get_log", { repoId, refs, skip, limit, query, seq: logSeq, linearHint });
};

export const getCommit = (repoId: string, hash: string): Promise<CommitDetail> =>
  invoke("get_commit", { repoId, hash });

/** Last line of a diff the backend cut short (it sends at most 600 lines). */
export const DIFF_TRUNCATED = "… diff truncated";

/** Unified diff for one path as changed by a commit (vs its first parent). */
export const diffCommitFile = (repoId: string, hash: string, path: string): Promise<string> =>
  invoke("diff_commit_file", { repoId, hash, path });

// `worktreePath` routes the action to a linked worktree's working dir. Omit (or
// pass undefined) to act on the repo's main worktree.
export const getStatus = shareRead(async (repoId: string, worktreePath?: string): Promise<WorkingStatus> => {
  if (worktreePath === undefined) {
    const scan = mainScan(repoId);
    scan.files = true;
    await Promise.resolve();
    // Branch tracking can fail even when a plain status still works.
    const status = await scan.rail?.then((r) => r.status, () => undefined);
    if (status) return status;
  }
  return invoke("get_status", { repoId, worktreePath });
});

/** Unified diff for one path. `staged` = index vs HEAD; else worktree vs index. */
export const diffFile = (
  repoId: string,
  path: string,
  staged: boolean,
  untracked: boolean,
  worktreePath?: string,
): Promise<string> => invoke("diff_file", { repoId, path, staged, untracked, worktreePath });

export const stageFiles = (repoId: string, paths: string[], worktreePath?: string): Promise<void> =>
  invoke("stage_files", { repoId, paths, worktreePath });

export const unstageFiles = (
  repoId: string,
  paths: string[],
  worktreePath?: string,
): Promise<void> => invoke("unstage_files", { repoId, paths, worktreePath });

export const discardFiles = (
  repoId: string,
  paths: string[],
  untracked: boolean,
  worktreePath?: string,
): Promise<void> => invoke("discard_files", { repoId, paths, untracked, worktreePath });

export const checkout = (repoId: string, refName: string, worktreePath?: string): Promise<void> =>
  invoke("checkout", { repoId, refName, worktreePath });

export const createBranch = (repoId: string, name: string, fromRef: string): Promise<void> =>
  invoke("create_branch", { repoId, name, fromRef });

export const renameBranch = (repoId: string, oldName: string, newName: string): Promise<void> =>
  invoke("rename_branch", { repoId, oldName, newName });

/** `force` = `-D` (used after a safe `-d` was refused with "not fully merged"). */
export const deleteBranch = (repoId: string, name: string, force: boolean): Promise<void> =>
  invoke("delete_branch", { repoId, name, force });

/** Fetch + prune all remotes. Resolves true if any ref changed. */
export const fetchRepo = (repoId: string): Promise<boolean> => invoke("fetch_repo", { repoId });

/**
 * Pull (ff-only) into the focused worktree; omit worktreePath for the main one.
 * Resolves false when already up to date (nothing was pulled).
 */
export const pullRepo = (repoId: string, worktreePath?: string): Promise<boolean> =>
  invoke("pull_repo", { repoId, worktreePath });

/**
 * Push `branch` to its upstream's remote (origin when none). `upstream` is the
 * branch's tracking ref ("origin/main"); `setUpstream` publishes (`-u`); `force`
 * uses `--force-with-lease`.
 */
export const pushBranch = (
  repoId: string,
  branch: string,
  upstream: string | null,
  setUpstream: boolean,
  force: boolean,
): Promise<void> => invoke("push_branch", { repoId, branch, upstream, setUpstream, force });

/**
 * Commit the staged changes in the worktree; `push` then pushes its branch
 * (publishing it when it has no upstream). Resolves to the new short hash.
 */
export const commitChanges = (
  repoId: string,
  message: string,
  push: boolean,
  worktreePath?: string,
): Promise<string> => invoke("commit_changes", { repoId, message, push, worktreePath });

export const compareRefs = (repoId: string, base: string, head: string): Promise<Comparison> =>
  invoke("compare_refs", { repoId, base, head });

/** One file's diff in `base...head` (capped like every diff). */
export const diffRangeFile = (
  repoId: string,
  base: string,
  head: string,
  path: string,
): Promise<string> => invoke("diff_range_file", { repoId, base, head, path });

/** Check `branch` out in a new worktree beside the repo, creating it from `from`
 *  if it doesn't exist. Resolves to the new worktree's path. */
export const addWorktree = (repoId: string, branch: string, from: string): Promise<string> =>
  invoke("add_worktree", { repoId, branch, from });

/** Error prefix when removal would also delete ignored files (see git::IGNORED_FILES). */
export const IGNORED_FILES = "ignored files: ";

/** `git worktree remove` — refuses worktrees with changes; never forced. Unless
 *  `deleteIgnored`, rejects with IGNORED_FILES + the list when ignored files exist. */
export const removeWorktree = (
  repoId: string,
  worktreePath: string,
  deleteIgnored: boolean,
): Promise<void> => invoke("remove_worktree", { repoId, worktreePath, deleteIgnored });

/** Forget worktrees whose directories were deleted. */
export const pruneWorktrees = (repoId: string): Promise<void> =>
  invoke("prune_worktrees", { repoId });

/** A branch against its review checkpoint (see git::review_states). */
export interface ReviewState {
  tip: string | null; // null = branch gone
  new: number;
  rewritten: boolean;
}

/** For each [checkpoint commit, branch]: tip and commits since. [b, b] just resolves b's tip. */
/** Hashes on local `branch` that `upstream` lacks, newest first (max 1,000). With
 *  no upstream: the commits no remote-tracking branch has. */
export const outgoingCommits = (
  repoId: string,
  branch: string,
  upstream: string | null,
): Promise<string[]> => invoke("outgoing_commits", { repoId, branch, upstream });

export const reviewStates = (repoId: string, items: [string, string][]): Promise<ReviewState[]> =>
  invoke("review_states", { repoId, items });

/**
 * Subscribe to backend repo-change notifications (sent only while the window is
 * visible). `changedAt` is when the last change was seen, in unix ms. Resolves to
 * an unlisten fn.
 */
export function onRepoChanged(
  cb: (repoId: string, changedAt: number) => void,
): Promise<UnlistenFn> {
  return listen<{ repoId: string; changedAt: number }>("repo-changed", (e) =>
    cb(e.payload.repoId, e.payload.changedAt),
  );
}

/**
 * Fires when the popover is shown. The window is only hidden, never destroyed, so
 * nothing re-renders on reopen: relative times stay frozen and plain working-tree
 * edits (which the .git watcher never sees) stay invisible. `show()` is always
 * paired with `set_focus()`, so focus-gained is the reliable "reopened" signal.
 */
export function onWindowShown(cb: () => void): Promise<UnlistenFn> {
  return getCurrentWindow().onFocusChanged(({ payload: focused }) => {
    if (focused) cb();
  });
}

/** Which Linux tray menu item was clicked. "quit" never arrives — Rust handles it. */
export type TrayMenuItem = "show" | "settings" | "updates";

/**
 * Linux-only. The tray icon there emits no click events (tray-icon 0.24), so the
 * tray is a menu and its Settings / Check-for-updates items live in the UI. Rust
 * shows the window and forwards the item id; this is what acts on it. Never fires
 * on macOS, where clicking the icon toggles the popover directly.
 */
export function onTrayMenu(cb: (item: TrayMenuItem) => void): Promise<UnlistenFn> {
  return listen<TrayMenuItem>("tray-menu", (e) => cb(e.payload));
}
