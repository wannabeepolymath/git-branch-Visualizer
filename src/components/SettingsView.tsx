import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  getSettings,
  normalizeTheme,
  removeRepo,
  THEME_NAMES,
  updateSettings,
  type OpenTarget,
  type PlatformInfo,
  type RepoInfo,
  type Settings,
  type ThemeName,
  type WindowMode,
} from "../lib/ipc";
import { PromptPopover } from "./ContextMenu";

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta"]);

// Name + one-line blurb + a few representative colors (panel, edge, accent, lane)
// for each theme's picker card. Kept in sync with the palettes in index.css.
const THEME_META: Record<
  ThemeName,
  { label: string; blurb: string; swatch: [string, string, string, string] }
> = {
  ink: { label: "Ink", blurb: "Blue-black, cool", swatch: ["#0b0d12", "#7aa2ff", "#5ee0b5", "#c792ea"] },
  dusk: { label: "Dusk", blurb: "Plum, lavender", swatch: ["#121019", "#f0a6d8", "#a9b4ff", "#8fe0b9"] },
  forest: { label: "Forest", blurb: "Green-black, moss", swatch: ["#0d1210", "#7fdca4", "#e6c07b", "#8cc8e8"] },
  ember: { label: "Ember", blurb: "Charcoal, copper", swatch: ["#13100e", "#f0a35e", "#e8c37a", "#a8c98a"] },
  contrast: { label: "Contrast", blurb: "True black, vivid", swatch: ["#000000", "#5cb8ff", "#ffc247", "#4ff0a0"] },
  linen: { label: "Linen", blurb: "Warm light", swatch: ["#fbfaf7", "#2a5fa8", "#1f7a52", "#9a5b12"] },
  frost: { label: "Frost", blurb: "Cool light", swatch: ["#f7f9fc", "#1f5fbf", "#a23f86", "#0f7b5f"] },
};

/** Tauri global-shortcut plugin format: modifiers joined by "+", then the key. */
function formatShortcut(e: KeyboardEvent): string | null {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");
  if (mods.length === 0) return null;
  // Letters/digits come from e.code: with Option held, macOS remaps e.key to
  // symbols ("©"), which the global-shortcut plugin can't parse.
  const codeKey =
    e.code.startsWith("Key") && e.code.length === 4
      ? e.code.slice(3)
      : e.code.startsWith("Digit") && e.code.length === 6
        ? e.code.slice(5)
        : null;
  const key = codeKey ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  return [...mods, key].join("+");
}

// Display-only: stored format stays Tauri's ("Alt+Shift+G"); Macs read ⌥⇧G.
const IS_MAC = navigator.platform.startsWith("Mac");
const MAC_MOD_SYMBOLS: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘" };
function displayShortcut(s: string): string {
  return IS_MAC ? s.split("+").map((p) => MAC_MOD_SYMBOLS[p] ?? p).join("") : s;
}

// Linux only: one window with different flags, not two interaction models.
const WINDOW_MODES: { mode: WindowMode; label: string }[] = [
  { mode: "window", label: "Regular window" },
  { mode: "popover", label: "Tray popover" },
];

const SECTION_IDS = [
  "repos",
  "general",
  "worktrees",
  "appearance",
  "graph",
  "updates",
  "commands",
] as const;
type SectionId = (typeof SECTION_IDS)[number];

// Read-only reference of the git command each button runs, grouped by area.
// Mirrors the ops in src-tauri/src/git.rs — keep in sync when a command's flags
// change there. Every command also runs with `git -C <repo> --no-optional-locks`.
const COMMAND_GROUPS: { group: string; items: { action: string; cmd: string }[] }[] = [
  {
    group: "Files",
    items: [
      { action: "Stage", cmd: "git add -- <paths>" },
      { action: "Unstage", cmd: "git restore --staged -- <paths>" },
      { action: "Discard changes", cmd: "git restore -- <paths>" },
      { action: "Discard untracked", cmd: "git clean -f -- <paths>" },
    ],
  },
  {
    group: "Branches",
    items: [
      { action: "Switch / checkout", cmd: "git checkout <ref>" },
      { action: "New branch", cmd: "git branch <name> [<from>]" },
      { action: "Rename branch", cmd: "git branch -m <old> <new>" },
      { action: "Delete branch", cmd: "git branch -d <name> (-D after confirming force)" },
    ],
  },
  {
    group: "Remote",
    items: [
      { action: "Fetch", cmd: "git fetch --all --prune" },
      { action: "Pull", cmd: "git pull --ff-only" },
      { action: "Publish branch", cmd: "git push --set-upstream origin <branch>" },
      { action: "Push", cmd: "git push <remote> <branch>:<upstream branch>" },
      { action: "Force push", cmd: "git push --force-with-lease <remote> <branch>:<upstream branch>" },
    ],
  },
  {
    group: "Worktree",
    items: [{ action: "Open (↗)", cmd: "your selected Worktrees command" }],
  },
];
const COMMAND_COUNT = COMMAND_GROUPS.reduce((n, g) => n + g.items.length, 0);

const OPEN_STORAGE_KEY = "bv.settingsOpen";

/** Read the persisted open-set. First run (nothing stored) → only Repositories. */
function loadOpenSections(): Set<SectionId> {
  const raw = localStorage.getItem(OPEN_STORAGE_KEY);
  if (raw === null) return new Set<SectionId>(["repos"]);
  return new Set(
    raw.split(",").filter((id): id is SectionId => (SECTION_IDS as readonly string[]).includes(id)),
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 text-faint transition-transform ${open ? "rotate-90" : ""}`}
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

/** One grouped-settings card: clickable header + collapsible body, matching the
 *  app's panel elevation (see ContextMenu). */
function Section({
  title,
  badge,
  open,
  onToggle,
  children,
}: {
  title: string;
  badge?: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="shrink-0 overflow-hidden rounded-lg border border-edge bg-panel">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset"
      >
        <ChevronIcon open={open} />
        <span className="flex-1 text-[12px] font-semibold text-fg">{title}</span>
        {badge !== undefined && (
          <span className="rounded-full bg-panel2 px-1.5 py-0.5 text-[10px] leading-none text-faint">
            {badge}
          </span>
        )}
      </button>
      {open && <div className="border-t border-edge py-2">{children}</div>}
    </div>
  );
}

/** Uppercase micro-heading used inside sections to label sub-groups. */
function GroupLabel({ children }: { children: string }) {
  return (
    <div className="px-3 pb-1 text-[10px] font-semibold tracking-wider text-faint uppercase">
      {children}
    </div>
  );
}

function XIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** Shared style for the small "Add …" outline buttons. */
const ADD_BTN =
  "flex items-center gap-1 rounded-md border border-edge bg-panel2 px-2.5 py-1 text-[11px] text-muted outline-none hover:bg-hover hover:text-fg focus-visible:ring-1 focus-visible:ring-accent";

/** Same shape as ADD_BTN, tinted for the one affirmative action in a row. */
const PRIMARY_BTN =
  "flex items-center gap-1 rounded-md border border-accent bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent outline-none hover:opacity-80 focus-visible:ring-1 focus-visible:ring-accent";

type UpdateStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "none" }
  | { kind: "available"; update: Update }
  | { kind: "downloading"; pct: number | null }
  | { kind: "ready" }
  | { kind: "error"; msg: string };

// Update state lives at module scope because the operation outlives the panel:
// collapsing the section, the Header back arrow and "Add repository" (which sends
// the view back to main) all unmount UpdatesBody, while the Rust-side download
// keeps running and swaps the bundle regardless. Component state would come back
// as "idle" — no pending-restart row, and a second concurrent install one click
// away. Only one Updates section exists, so a single subscriber is enough.
let sharedStatus: UpdateStatus = { kind: "idle" };
let notifyStatus: ((s: UpdateStatus) => void) | null = null;
function setShared(s: UpdateStatus) {
  sharedStatus = s;
  notifyStatus?.(s);
}

// Last tray-click counter each of the two effects below acted on. React runs every
// effect on mount whatever its deps say — deps only gate re-runs — so a counter with
// no record of what was consumed would replay the last click on every Settings mount:
// an unasked-for network check and the Updates section forced open over the user's
// persisted collapse. Two trackers because child effects run before the parent's, and
// one shared tracker would let UpdatesBody swallow the trigger that reveals the section.
let openHandled = 0;
let checkHandled = 0;

// "ready" counts as busy: re-checking from there discards the only Restart button,
// and check() would just find the same update again — the running binary keeps its
// old version until the relaunch.
const isBusy = (s: UpdateStatus) =>
  s.kind === "checking" || s.kind === "downloading" || s.kind === "ready";

/**
 * Check → download → restart, against the GitHub Releases endpoint configured in
 * tauri.conf.json. Downloading replaces the .app bundle in place; the new binary
 * only runs after a relaunch, hence the two-step flow.
 */
function UpdatesBody({ canSelfUpdate, autoCheck }: { canSelfUpdate: boolean; autoCheck: number }) {
  const [version, setVersion] = useState("");
  const [status, setStatus] = useState<UpdateStatus>(sharedStatus);
  useEffect(() => {
    void getVersion().then(setVersion);
  }, []);
  useEffect(() => {
    notifyStatus = setStatus;
    setStatus(sharedStatus); // catch up on whatever finished while unmounted
    return () => {
      notifyStatus = null;
    };
  }, []);

  const busy = isBusy(status);

  const runCheck = async () => {
    // Each check that finds an update allocates an entry in Rust's resource table;
    // dropping the handle strands it for the life of the process.
    const prev = sharedStatus;
    if (prev.kind === "available") void prev.update.close().catch(() => {});
    setShared({ kind: "checking" });
    try {
      // The plugin defaults to no timeout, so a captive portal that accepts the
      // connection and never answers leaves "Checking…" up with the button
      // disabled forever. Metadata that hasn't arrived in 30s is not coming.
      const update = await check({ timeout: 30_000 });
      setShared(update ? { kind: "available", update } : { kind: "none" });
    } catch (e) {
      setShared({ kind: "error", msg: String(e) });
    }
  };

  // The Linux tray's "Check for updates" item, which App forwards as a counter so a
  // second click re-checks. Reads the shared status rather than `busy` so it can't
  // clobber a download that started before this mount.
  useEffect(() => {
    if (autoCheck > checkHandled && canSelfUpdate && !isBusy(sharedStatus)) {
      checkHandled = autoCheck;
      void runCheck();
    }
  }, [autoCheck]);

  const install = async (update: Update) => {
    setShared({ kind: "downloading", pct: null });
    let total = 0;
    let got = 0;
    try {
      await update.downloadAndInstall(
        (e) => {
          if (e.event === "Started") {
            total = e.data.contentLength ?? 0;
          } else if (e.event === "Progress") {
            got += e.data.chunkLength;
            setShared({
              kind: "downloading",
              pct: total ? Math.round((got / total) * 100) : null,
            });
          }
        },
        // Also unbounded by default, and a stalled download now sticks around
        // across unmounts. reqwest's timeout covers the whole response body, so
        // this has to clear a legitimate multi-megabyte fetch on a slow line.
        { timeout: 600_000 },
      );
      setShared({ kind: "ready" });
    } catch (e) {
      setShared({ kind: "error", msg: String(e) });
    }
  };

  return (
    <div className="px-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] text-fg">
          Version <span className="font-mono text-muted">{version}</span>
        </span>
        {canSelfUpdate && (
          <button className={ADD_BTN} disabled={busy} onClick={() => void runCheck()}>
            {status.kind === "checking" ? "Checking…" : "Check for updates"}
          </button>
        )}
      </div>

      {/*
        deb/rpm installs can't self-update: the bundler only emits updater artifacts
        for AppImage on Linux, so latest.json's single linux entry would hand a
        deb-installed binary AppImage bytes and fail in install_deb. Saying so beats
        a button that always errors.
      */}
      {!canSelfUpdate && (
        <p className="mt-2 text-[11px] text-faint">
          Installed from a system package — update through your package manager, or
          download the latest release.
        </p>
      )}

      {status.kind === "none" && (
        <p className="mt-2 text-[11px] text-faint">You’re on the latest version.</p>
      )}

      {status.kind === "available" && (
        <div className="mt-2 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-fg">Version {status.update.version} is available</div>
            {status.update.body && (
              <div className="mt-0.5 max-h-24 overflow-y-auto text-[10px] leading-relaxed whitespace-pre-wrap text-faint">
                {status.update.body}
              </div>
            )}
          </div>
          <button
            className={`shrink-0 ${PRIMARY_BTN}`}
            onClick={() => void install(status.update)}
          >
            Download &amp; install
          </button>
        </div>
      )}

      {status.kind === "downloading" && (
        <p className="mt-2 text-[11px] text-muted">
          Downloading…{status.pct !== null && ` ${status.pct}%`}
        </p>
      )}

      {status.kind === "ready" && (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-fg">Installed — restart to finish.</span>
          <button className={`shrink-0 ${PRIMARY_BTN}`} onClick={() => void relaunch()}>
            Restart now
          </button>
        </div>
      )}

      {status.kind === "error" && (
        <p className="mt-2 text-[11px] break-words text-del">{status.msg}</p>
      )}
    </div>
  );
}

export function SettingsView({
  settings,
  platform,
  checkUpdates,
  onSettingsChange,
  onAddRepo,
  onToast,
}: {
  settings: Settings;
  platform: PlatformInfo;
  /** Bumped by App when the Linux tray's "Check for updates" item is clicked. */
  checkUpdates: number;
  onSettingsChange: (s: Settings) => void;
  onAddRepo: () => void;
  onToast: (msg: string) => void;
}) {
  const [removeTarget, setRemoveTarget] = useState<{ x: number; y: number; repo: RepoInfo } | null>(
    null,
  );
  const [recording, setRecording] = useState(false);
  const [openSections, setOpenSections] = useState<Set<SectionId>>(loadOpenSections);
  const toggleSection = (id: SectionId) =>
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localStorage.setItem(OPEN_STORAGE_KEY, [...next].join(","));
      return next;
    });
  // The tray item points at a section a fresh install has collapsed (loadOpenSections
  // opens only Repositories), so reveal it — UpdatesBody runs the check once mounted.
  useEffect(() => {
    if (checkUpdates > openHandled) {
      openHandled = checkUpdates;
      setOpenSections((prev) => new Set(prev).add("updates"));
    }
  }, [checkUpdates]);
  const [cppText, setCppText] = useState(String(settings.commitsPerPage));
  useEffect(() => setCppText(String(settings.commitsPerPage)), [settings.commitsPerPage]);
  // Local copy for smooth typing; persisted on blur (like commits-per-page).
  const [targets, setTargets] = useState<OpenTarget[]>(settings.openTargets);
  useEffect(() => setTargets(settings.openTargets), [settings.openTargets]);

  // A write replaces the whole settings blob, so two writes built from the same
  // stale `settings` prop silently revert each other — editing a target's command
  // and then clicking "Add target" is the everyday case (blur fires, then click,
  // both merging into the pre-edit snapshot). Queue writes and rebuild each one
  // from what the previous write actually persisted. Pass a function for any patch
  // derived from current values.
  const writeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const patch = (next: Partial<Settings> | ((cur: Settings) => Partial<Settings>)) => {
    const done = writeQueue.current
      .catch(() => {}) // a failed write must not wedge the queue
      .then(getSettings)
      .then((cur) =>
        updateSettings({ ...cur, ...(typeof next === "function" ? next(cur) : next) }),
      )
      .then(onSettingsChange)
      .catch((e: unknown) => onToast(String(e)));
    writeQueue.current = done;
    return done;
  };

  const editTarget = (i: number, next: Partial<OpenTarget>) =>
    setTargets((ts) => ts.map((t, j) => (j === i ? { ...t, ...next } : t)));

  const commitTargets = () => {
    if (JSON.stringify(targets) !== JSON.stringify(settings.openTargets)) {
      void patch({ openTargets: targets });
    }
  };

  const addTarget = () =>
    void patch((cur) => ({
      openTargets: [
        ...cur.openTargets,
        { id: crypto.randomUUID(), name: "New", command: "code {path}" },
      ],
    }));

  const removeOpenTarget = (id: string) =>
    void patch((cur) => {
      const next = cur.openTargets.filter((t) => t.id !== id);
      return {
        openTargets: next,
        // Keep the default pointing at something real.
        defaultOpenTarget:
          cur.defaultOpenTarget === id ? (next[0]?.id ?? null) : cur.defaultOpenTarget,
      };
    });

  const commitCommitsPerPage = () => {
    const parsed = Math.round(Number(cppText));
    const n = Number.isFinite(parsed) ? Math.min(1000, Math.max(50, parsed)) : settings.commitsPerPage;
    setCppText(String(n));
    if (n !== settings.commitsPerPage) void patch({ commitsPerPage: n });
  };

  const onShortcutKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    e.preventDefault();
    if (e.key === "Escape") {
      setRecording(false);
      e.currentTarget.blur();
      return;
    }
    if (MODIFIER_KEYS.has(e.key)) return; // waiting for a non-modifier key
    const combo = formatShortcut(e);
    if (!combo) return; // no modifier held yet — keep recording
    setRecording(false);
    e.currentTarget.blur();
    void patch({ shortcut: combo });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        <Section
          title="Repositories"
          badge={settings.repos.length}
          open={openSections.has("repos")}
          onToggle={() => toggleSection("repos")}
        >
          {settings.repos.length === 0 && (
            <div className="px-3 py-1 text-[11px] text-faint">No repositories yet</div>
          )}
          {settings.repos.map((r) => {
            const active = r.id === settings.activeRepoId;
            return (
              <div key={r.id} className="group flex items-center gap-2 px-3 py-1.5 hover:bg-hover">
                <span
                  aria-hidden
                  className={`size-1.5 shrink-0 rounded-full ${active ? "bg-accent" : "bg-transparent"}`}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-[12px] ${active ? "font-medium text-accent" : "text-fg"}`}
                  >
                    {r.name}
                  </div>
                  <div className="truncate text-[10px] text-faint">{r.path}</div>
                </div>
                <button
                  aria-label={`Remove ${r.name}`}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint opacity-0 outline-none group-hover:opacity-100 hover:bg-panel2 hover:text-del focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-accent"
                  onClick={(e) => setRemoveTarget({ x: e.clientX, y: e.clientY, repo: r })}
                >
                  <XIcon />
                </button>
              </div>
            );
          })}
          <div className="px-3 pt-1.5">
            <button className={ADD_BTN} onClick={onAddRepo}>
              <PlusIcon /> Add repository
            </button>
          </div>
        </Section>

        <Section
          title="General"
          open={openSections.has("general")}
          onToggle={() => toggleSection("general")}
        >
          <div className="px-3 pb-1">
            <label className="mb-1 block text-[11px] text-muted" htmlFor="shortcut-recorder">
              Global shortcut
            </label>
            <button
              id="shortcut-recorder"
              type="button"
              aria-label="Global shortcut recorder. Focus and press a key combination to set it."
              disabled={!platform.shortcutSupported}
              onClick={(e) => e.currentTarget.focus()} // macOS WebKit doesn't focus buttons on click
              onFocus={() => setRecording(true)}
              onBlur={() => setRecording(false)}
              onKeyDown={onShortcutKeyDown}
              className={`w-full rounded-md border bg-surface px-2 py-1.5 text-left text-[12px] outline-none disabled:text-faint disabled:hover:border-edge ${
                recording ? "border-accent text-accent" : "border-edge text-fg hover:border-muted"
              }`}
            >
              {recording ? "Press a key combination… (Esc to cancel)" : displayShortcut(settings.shortcut)}
            </button>
            {!platform.shortcutSupported && (
              <p className="mt-1 text-[10px] text-faint">
                Global shortcuts require an X11 session.
              </p>
            )}
          </div>
          {/* Linux only: macOS already has a working tray popover, so a mode
              switch there would be UI nobody asked for. */}
          {platform.platform === "linux" && (
            <fieldset className="pb-1">
              <legend className="mb-1 px-3 text-[11px] text-muted">Window mode</legend>
              {WINDOW_MODES.map(({ mode, label }) => (
                <label
                  key={mode}
                  className="flex items-center gap-2.5 px-3 py-2 text-[12px] text-fg hover:bg-hover"
                >
                  <input
                    type="radio"
                    name="window-mode"
                    className="size-3.5 shrink-0 accent-accent"
                    checked={settings.windowMode === mode}
                    onChange={() => void patch({ windowMode: mode })}
                  />
                  {label}
                </label>
              ))}
              {/* Under Wayland popover mode only strips the titlebar: blur-dismiss is
                  X11-gated in Rust, and always-on-top/skip-taskbar aren't in the
                  protocol and fail silently. Warned rather than hidden — hiding the
                  radios would strand anyone already in popover mode. */}
              <p className="px-3 pt-0.5 text-[10px] leading-relaxed text-faint">
                Tray popover needs a system tray — GNOME requires the AppIndicator extension.
                {!platform.shortcutSupported &&
                  " Hiding on blur and staying on top need an X11 session."}
              </p>
            </fieldset>
          )}
          <label className="flex items-center gap-2.5 px-3 py-2 text-[12px] text-fg hover:bg-hover">
            <input
              type="checkbox"
              className="size-3.5 shrink-0 accent-accent"
              checked={settings.launchAtLogin}
              onChange={(e) => void patch({ launchAtLogin: e.target.checked })}
            />
            Launch at login
          </label>
          <label className="flex items-center gap-2.5 px-3 py-2 text-[12px] text-fg hover:bg-hover">
            <input
              type="checkbox"
              className="size-3.5 shrink-0 accent-accent"
              checked={settings.confirmActions}
              onChange={(e) => void patch({ confirmActions: e.target.checked })}
            />
            Confirm before staging and other file actions (destructive ones always ask)
          </label>
        </Section>

        <Section
          title="Worktrees"
          badge={settings.openTargets.length}
          open={openSections.has("worktrees")}
          onToggle={() => toggleSection("worktrees")}
        >
          <div className="px-3">
            <p className="mb-2 text-[10px] leading-relaxed text-faint">
              Commands to open a worktree. <span className="text-muted">{"{path}"}</span> is replaced
              with the worktree folder; the selected default is used by the ↗ button.
            </p>
            <div className="flex flex-col gap-1.5">
              {targets.map((t, i) => (
                <div key={t.id} className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="default-open-target"
                    className="size-3.5 shrink-0 accent-accent"
                    checked={settings.defaultOpenTarget === t.id}
                    onChange={() => void patch({ defaultOpenTarget: t.id })}
                    title="Use as the default (↗) target"
                  />
                  <input
                    value={t.name}
                    placeholder="Name"
                    aria-label="Target name"
                    onChange={(e) => editTarget(i, { name: e.target.value })}
                    onBlur={commitTargets}
                    className="w-20 shrink-0 rounded-md border border-edge bg-surface px-1.5 py-1 text-[12px] outline-none focus:border-accent"
                  />
                  <input
                    value={t.command}
                    placeholder="code {path}"
                    aria-label="Target command"
                    onChange={(e) => editTarget(i, { command: e.target.value })}
                    onBlur={commitTargets}
                    className="min-w-0 flex-1 rounded-md border border-edge bg-surface px-1.5 py-1 font-mono text-[11px] outline-none focus:border-accent"
                  />
                  <button
                    aria-label={`Remove ${t.name}`}
                    className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint outline-none hover:bg-panel2 hover:text-del focus-visible:ring-1 focus-visible:ring-accent"
                    onClick={() => removeOpenTarget(t.id)}
                  >
                    <XIcon />
                  </button>
                </div>
              ))}
            </div>
            <button className={`mt-2 ${ADD_BTN}`} onClick={addTarget}>
              <PlusIcon /> Add target
            </button>
          </div>
        </Section>

        <Section
          title="Appearance"
          open={openSections.has("appearance")}
          onToggle={() => toggleSection("appearance")}
        >
          <div className="grid grid-cols-3 gap-2 px-3">
            {THEME_NAMES.map((t) => {
              const m = THEME_META[t];
              const active = normalizeTheme(settings.theme) === t;
              return (
                <button
                  key={t}
                  aria-pressed={active}
                  onClick={() => void patch({ theme: t })}
                  className={`overflow-hidden rounded-md border text-left outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                    active
                      ? "border-accent bg-accent-soft ring-1 ring-accent"
                      : "border-edge hover:border-muted"
                  }`}
                >
                  <div className="flex h-8 items-center justify-center gap-1" style={{ background: m.swatch[0] }}>
                    <span className="size-2.5 rounded-full" style={{ background: m.swatch[2] }} />
                    <span className="size-2.5 rounded-full" style={{ background: m.swatch[3] }} />
                    <span className="size-2.5 rounded-full" style={{ background: m.swatch[1] }} />
                  </div>
                  <div className="px-2 py-1.5">
                    <div className="flex items-center justify-between gap-1 text-[12px] font-medium text-fg">
                      <span className="truncate">{m.label}</span>
                      {active && (
                        <span className="shrink-0 text-accent">
                          <CheckIcon />
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[10px] text-faint">{m.blurb}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </Section>

        <Section
          title="Graph"
          open={openSections.has("graph")}
          onToggle={() => toggleSection("graph")}
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <label className="text-[12px] text-fg" htmlFor="commits-per-page">
              Commits per page
            </label>
            <input
              id="commits-per-page"
              type="number"
              min={50}
              max={1000}
              value={cppText}
              onChange={(e) => setCppText(e.target.value)}
              onBlur={commitCommitsPerPage}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              className="w-20 rounded-md border border-edge bg-surface px-1.5 py-1 text-[12px] outline-none focus:border-accent"
            />
          </div>
          <label className="flex items-center gap-2.5 px-3 py-2 text-[12px] text-fg hover:bg-hover">
            <input
              type="checkbox"
              className="size-3.5 shrink-0 accent-accent"
              checked={settings.showRemoteBranches}
              onChange={(e) => void patch({ showRemoteBranches: e.target.checked })}
            />
            Show remote branches by default
          </label>
        </Section>

        <Section
          title="Updates"
          open={openSections.has("updates")}
          onToggle={() => toggleSection("updates")}
        >
          <UpdatesBody canSelfUpdate={platform.canSelfUpdate} autoCheck={checkUpdates} />
        </Section>

        <Section
          title="Commands"
          badge={COMMAND_COUNT}
          open={openSections.has("commands")}
          onToggle={() => toggleSection("commands")}
        >
          <p className="mb-2 px-3 text-[10px] leading-relaxed text-faint">
            The git command each button runs, for reference. Read-only — select any line to copy.
          </p>
          <div className="flex flex-col gap-3">
            {COMMAND_GROUPS.map((g) => (
              <div key={g.group}>
                <GroupLabel>{g.group}</GroupLabel>
                <div className="flex flex-col">
                  {g.items.map((c) => (
                    <div
                      key={c.action}
                      className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-2 px-3 py-1"
                    >
                      <span className="truncate text-[11px] text-muted">{c.action}</span>
                      <code className="min-w-0 overflow-x-auto rounded-sm bg-panel2 px-1.5 py-0.5 font-mono text-[10.5px] whitespace-nowrap text-fg select-text">
                        {c.cmd}
                      </code>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>

      {removeTarget && (
        <PromptPopover
          x={removeTarget.x}
          y={removeTarget.y}
          title={`Remove ${removeTarget.repo.name}?`}
          confirmLabel="Remove"
          danger
          onClose={() => setRemoveTarget(null)}
          onConfirm={async () => {
            const next = await removeRepo(removeTarget.repo.id);
            onToast(`Removed ${removeTarget.repo.name}`);
            onSettingsChange(next);
          }}
        />
      )}
    </div>
  );
}
