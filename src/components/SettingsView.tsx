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
import { IconButton, Monogram, tildePath } from "./Header";
import { Icon } from "./Icon";

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta"]);

// Name + one-line blurb + a few representative colors (panel, edge, accent, lane)
// for each theme's picker card. Kept in sync with the palettes in index.css.
const THEME_META: Record<
  ThemeName,
  { label: string; blurb: string; swatch: [string, string, string, string] }
> = {
  ink: {
    label: "Ink",
    blurb: "Blue-black, cool",
    swatch: ["#0b0d12", "#7aa2ff", "#5ee0b5", "#c792ea"],
  },
  dusk: {
    label: "Dusk",
    blurb: "Plum, lavender",
    swatch: ["#121019", "#f0a6d8", "#a9b4ff", "#8fe0b9"],
  },
  forest: {
    label: "Forest",
    blurb: "Green-black, moss",
    swatch: ["#0d1210", "#7fdca4", "#e6c07b", "#8cc8e8"],
  },
  ember: {
    label: "Ember",
    blurb: "Charcoal, copper",
    swatch: ["#13100e", "#f0a35e", "#e8c37a", "#a8c98a"],
  },
  contrast: {
    label: "Contrast",
    blurb: "True black, vivid",
    swatch: ["#000000", "#5cb8ff", "#ffc247", "#4ff0a0"],
  },
  linen: {
    label: "Linen",
    blurb: "Warm light",
    swatch: ["#fbfaf7", "#2a5fa8", "#1f7a52", "#9a5b12"],
  },
  frost: {
    label: "Frost",
    blurb: "Cool light",
    swatch: ["#f7f9fc", "#1f5fbf", "#a23f86", "#0f7b5f"],
  },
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
  // Everything else by e.code too ("Space", "ArrowUp", "Comma"): the plugin parses
  // those names, but not e.key's " " or shifted symbols like "<".
  const key = codeKey ?? (e.code || (e.key.length === 1 ? e.key.toUpperCase() : e.key));
  return [...mods, key].join("+");
}

// Display-only: stored format stays Tauri's ("Alt+Shift+G"); Macs read ⌥⇧G.
const IS_MAC = navigator.platform.startsWith("Mac");
const MAC_MOD_SYMBOLS: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘" };
function displayShortcut(s: string): string {
  return IS_MAC
    ? s
        .split("+")
        .map((p) => MAC_MOD_SYMBOLS[p] ?? p)
        .join("")
    : s;
}

// Linux only: one window with different flags, not two interaction models.
const WINDOW_MODES: { mode: WindowMode; label: string }[] = [
  { mode: "window", label: "Regular window" },
  { mode: "popover", label: "Tray popover" },
];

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
      {
        action: "Force push",
        cmd: "git push --force-with-lease <remote> <branch>:<upstream branch>",
      },
    ],
  },
  {
    group: "Worktree",
    items: [{ action: "Open (↗)", cmd: "your selected Worktrees command" }],
  },
];
/** One labelled on/off row. */
function Toggle({
  title,
  info,
  checked,
  onChange,
}: {
  title: string;
  info?: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="setrow">
      <span className="stack grow">
        <b>{title}</b>
        {info && <span className="meta">{info}</span>}
      </span>
      <button
        role="switch"
        aria-checked={checked}
        aria-label={title}
        className="switch"
        onClick={() => onChange(!checked)}
      >
        <i />
      </button>
    </div>
  );
}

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
    <div id="updates">
      <div className="setrow">
        <span className="stack grow">
          <b>
            Version <span className="mono meta">{version}</span>
          </b>
          {!canSelfUpdate && (
            // deb/rpm installs can't self-update: the bundler only emits updater
            // artifacts for AppImage on Linux, so latest.json's single linux entry
            // would hand a deb-installed binary AppImage bytes and fail in
            // install_deb. Saying so beats a button that always errors.
            <span className="meta">
              Installed from a system package — update through your package manager, or download the
              latest release.
            </span>
          )}
          {status.kind === "none" && <span className="meta">You’re on the latest version.</span>}
          {status.kind === "downloading" && (
            <span className="meta">Downloading…{status.pct !== null && ` ${status.pct}%`}</span>
          )}
          {status.kind === "ready" && <span className="meta">Installed — restart to finish.</span>}
          {status.kind === "error" && <span className="red break-words">{status.msg}</span>}
        </span>
        {status.kind === "ready" ? (
          <button className="btn primary" onClick={() => void relaunch()}>
            Restart now
          </button>
        ) : (
          canSelfUpdate && (
            <button className="btn bordered" disabled={busy} onClick={() => void runCheck()}>
              {status.kind === "checking" ? "Checking…" : "Check for updates"}
            </button>
          )
        )}
      </div>
      {status.kind === "available" && (
        <div className="setrow">
          <span className="stack grow">
            <b>Version {status.update.version} is available</b>
            {status.update.body && (
              <span
                className="meta"
                style={{ maxHeight: 96, overflowY: "auto", whiteSpace: "pre-wrap" }}
              >
                {status.update.body}
              </span>
            )}
          </span>
          <button className="btn primary" onClick={() => void install(status.update)}>
            Download &amp; install
          </button>
        </div>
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
  // The tray's "Check for updates" item: bring the Updates rows into view
  // (UpdatesBody runs the check once mounted).
  useEffect(() => {
    if (checkUpdates > openHandled) {
      openHandled = checkUpdates;
      document.getElementById("updates")?.scrollIntoView({ block: "center" });
    }
  }, [checkUpdates]);
  const [cppText, setCppText] = useState(String(settings.commitsPerPage));
  useEffect(() => setCppText(String(settings.commitsPerPage)), [settings.commitsPerPage]);
  // Local copy for smooth typing; persisted on blur (like commits-per-page).
  const [targets, setTargets] = useState<OpenTarget[]>(settings.openTargets);
  // Edited since the last blur: a save landing now must not wipe what's being typed.
  const targetsDirty = useRef(false);
  useEffect(() => {
    if (!targetsDirty.current) setTargets(settings.openTargets);
  }, [settings.openTargets]);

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
      .then((cur) => updateSettings({ ...cur, ...(typeof next === "function" ? next(cur) : next) }))
      .then(onSettingsChange)
      .catch((e: unknown) => onToast(String(e)));
    writeQueue.current = done;
    return done;
  };

  const editTarget = (i: number, next: Partial<OpenTarget>) => {
    targetsDirty.current = true;
    setTargets((ts) => ts.map((t, j) => (j === i ? { ...t, ...next } : t)));
  };

  const commitTargets = () => {
    targetsDirty.current = false;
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
    const n = Number.isFinite(parsed)
      ? Math.min(1000, Math.max(50, parsed))
      : settings.commitsPerPage;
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

  const theme = normalizeTheme(settings.theme);

  return (
    <div className="stack grow">
      <div className="bar rule">
        <h1>Settings</h1>
      </div>
      <div className="scroll">
        <div className="settings">
          <h2>Appearance</h2>
          <div className="themes">
            {THEME_NAMES.map((t) => {
              const m = THEME_META[t];
              return (
                <button
                  key={t}
                  className={`theme ${theme === t ? "chosen" : ""}`}
                  aria-pressed={theme === t}
                  title={m.blurb}
                  onClick={() => void patch({ theme: t })}
                >
                  <span className="swatch" style={{ background: m.swatch[0], color: m.swatch[1] }}>
                    <Icon name="graph" size={20} />
                    <span>
                      <i />
                      <i />
                    </span>
                  </span>
                  {m.label}
                </button>
              );
            })}
          </div>

          <h2>Repositories</h2>
          {settings.repos.length === 0 && <p className="meta">No repositories yet</p>}
          {settings.repos.map((r) => (
            <div key={r.id} className="setrow">
              <Monogram repo={r} />
              <span className="stack grow" style={{ minWidth: 0 }}>
                <b className="ellipsis">{r.name}</b>
                <span className="meta ellipsis">{tildePath(r.path)}</span>
              </span>
              {r.id === settings.activeRepoId && <span className="chip green">Open</span>}
              <IconButton
                icon="x"
                label={`Remove ${r.name}`}
                onClick={(e) => setRemoveTarget({ x: e.clientX, y: e.clientY, repo: r })}
              />
            </div>
          ))}
          <div className="setrow">
            <button className="btn bordered" onClick={onAddRepo}>
              <Icon name="plus" size={14} />
              Add repository
            </button>
          </div>

          <h2>General</h2>
          <div className="setrow">
            <span className="stack grow">
              <b>Global shortcut</b>
              <span className="meta">
                {platform.shortcutSupported
                  ? "Shows or hides the window from anywhere."
                  : "Global shortcuts require an X11 session."}
              </span>
            </span>
            <button
              id="shortcut-recorder"
              type="button"
              className={`btn bordered ${recording ? "sky" : ""}`}
              aria-label="Global shortcut recorder. Focus and press a key combination to set it."
              disabled={!platform.shortcutSupported}
              onClick={(e) => e.currentTarget.focus()} // macOS WebKit doesn't focus buttons on click
              onFocus={() => setRecording(true)}
              onBlur={() => setRecording(false)}
              onKeyDown={onShortcutKeyDown}
            >
              {recording ? "Press keys… (Esc cancels)" : displayShortcut(settings.shortcut)}
            </button>
          </div>
          {/* Linux only: macOS already has a working tray popover, so a mode
              switch there would be UI nobody asked for. */}
          {platform.platform === "linux" && (
            <div className="setrow">
              <span className="stack grow">
                <b>Window mode</b>
                {/* Under Wayland popover mode only strips the titlebar: blur-dismiss is
                    X11-gated in Rust, and always-on-top/skip-taskbar aren't in the
                    protocol and fail silently. Warned rather than hidden — hiding the
                    choice would strand anyone already in popover mode. */}
                <span className="meta">
                  Tray popover needs a system tray — GNOME requires the AppIndicator extension.
                  {!platform.shortcutSupported &&
                    " Hiding on blur and staying on top need an X11 session."}
                </span>
              </span>
              <div className="seg" role="radiogroup" aria-label="Window mode">
                {WINDOW_MODES.map(({ mode, label }) => (
                  <button
                    key={mode}
                    role="radio"
                    aria-checked={settings.windowMode === mode}
                    className={settings.windowMode === mode ? "on" : ""}
                    onClick={() => void patch({ windowMode: mode })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <Toggle
            title="Launch at login"
            checked={settings.launchAtLogin}
            onChange={(on) => void patch({ launchAtLogin: on })}
          />
          <Toggle
            title="Confirm file actions"
            info="Ask before staging and other file actions. Destructive ones always ask."
            checked={settings.confirmActions}
            onChange={(on) => void patch({ confirmActions: on })}
          />

          <h2>Graph</h2>
          <div className="setrow">
            <label className="stack grow" htmlFor="commits-per-page">
              <b>Commits per page</b>
              <span className="meta">Between 50 and 1,000.</span>
            </label>
            <input
              id="commits-per-page"
              className="field"
              style={{ width: 90 }}
              type="number"
              min={50}
              max={1000}
              value={cppText}
              onChange={(e) => setCppText(e.target.value)}
              onBlur={commitCommitsPerPage}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          </div>
          <Toggle
            title="Show remote branches"
            info="List remote branches in the sidebar by default."
            checked={settings.showRemoteBranches}
            onChange={(on) => void patch({ showRemoteBranches: on })}
          />

          <h2>Open worktrees in</h2>
          <p className="meta" style={{ marginBottom: 8 }}>
            Commands to open a worktree. <code className="mono">{"{path}"}</code> is replaced with
            the worktree folder. The selected one is the default.
          </p>
          {targets.map((t, i) => (
            <div key={t.id} className="setrow" style={{ gap: 8 }}>
              <input
                type="radio"
                name="default-open-target"
                style={{ accentColor: "var(--sky)", flex: "none" }}
                checked={settings.defaultOpenTarget === t.id}
                onChange={() => void patch({ defaultOpenTarget: t.id })}
                title="Use as the default"
                aria-label={`Use ${t.name} as the default`}
              />
              <input
                className="field"
                style={{ width: 96, flex: "none" }}
                value={t.name}
                placeholder="Name"
                aria-label="Target name"
                onChange={(e) => editTarget(i, { name: e.target.value })}
                onBlur={commitTargets}
              />
              <input
                className="field mono"
                value={t.command}
                placeholder="code {path}"
                aria-label="Target command"
                onChange={(e) => editTarget(i, { command: e.target.value })}
                onBlur={commitTargets}
              />
              <IconButton
                icon="x"
                label={`Remove ${t.name}`}
                onClick={() => removeOpenTarget(t.id)}
              />
            </div>
          ))}
          <div className="setrow">
            <button className="btn bordered" onClick={addTarget}>
              <Icon name="plus" size={14} />
              Add target
            </button>
          </div>

          <h2>Updates</h2>
          <UpdatesBody canSelfUpdate={platform.canSelfUpdate} autoCheck={checkUpdates} />

          <h2>Git commands</h2>
          <p className="meta" style={{ marginBottom: 8 }}>
            The git command each button runs, for reference. Select any line to copy it.
          </p>
          {COMMAND_GROUPS.map((g) => (
            <details key={g.group} className="setrow" style={{ display: "block" }}>
              <summary style={{ cursor: "default" }}>
                <b>{g.group}</b> <span className="meta">{g.items.length}</span>
              </summary>
              {g.items.map((c) => (
                <div
                  key={c.action}
                  className="row"
                  style={{ gap: 10, paddingTop: 8, alignItems: "baseline" }}
                >
                  <span className="meta" style={{ width: 110, flex: "none" }}>
                    {c.action}
                  </span>
                  <code className="mono grow select-text" style={{ overflowWrap: "anywhere" }}>
                    {c.cmd}
                  </code>
                </div>
              ))}
            </details>
          ))}
        </div>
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
