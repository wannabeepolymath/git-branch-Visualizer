import { useState } from "react";
import { commitChanges } from "../lib/ipc";

/**
 * Commit message + Commit / Commit & Push. Mount with `key` = the target
 * (repo + worktree) so each worktree keeps its own draft, saved across restarts.
 * Errors (hooks, signing, rejected push) stay inline until the next attempt.
 */
export function CommitBox({
  repoId,
  worktreePath,
  stagedCount,
  onToast,
  onChanged,
}: {
  repoId: string;
  worktreePath?: string;
  stagedCount: number;
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
  const key = `bv.draft.${repoId}\n${worktreePath ?? ""}`;
  const [msg, setMsgState] = useState(() => localStorage.getItem(key) ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setMsg = (v: string) => {
    setMsgState(v);
    if (v) localStorage.setItem(key, v);
    else localStorage.removeItem(key);
  };

  const ready = !busy && stagedCount > 0 && msg.trim() !== "";
  const run = (push: boolean) => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    commitChanges(repoId, msg, push, worktreePath)
      .then((hash) => {
        setMsg("");
        onToast(push ? `Committed ${hash} and pushed` : `Committed ${hash}`);
      })
      .catch((e: unknown) => {
        const m = String(e);
        // ponytail: the backend's wording marks "commit landed, push didn't"; keep in sync with commit_changes.
        if (m.startsWith("Committed ")) setMsg("");
        setError(m);
        onToast(m.split("\n")[0]);
      })
      .finally(() => {
        setBusy(false);
        onChanged();
      });
  };

  return (
    <div className="border-t border-edge bg-panel px-3 py-2">
      {error && (
        <div
          role="alert"
          className="mb-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded border border-del/30 bg-del/10 px-2 py-1.5 font-mono text-[10.5px] text-del select-text"
        >
          {error}
        </div>
      )}
      <textarea
        value={msg}
        rows={2}
        aria-label="Commit message"
        placeholder={stagedCount > 0 ? "Commit message (⌘↵ to commit)" : "Stage files to commit"}
        onChange={(e) => setMsg(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            run(e.shiftKey);
          }
        }}
        className="block w-full resize-y rounded border border-edge bg-surface px-2 py-1 text-[12px] text-fg outline-none placeholder:text-faint focus:border-accent"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <button
          disabled={!ready}
          title="Commit, then push this branch (⇧⌘↵)"
          className="rounded px-2 py-1 text-[11px] text-muted hover:bg-hover disabled:opacity-50"
          onClick={() => run(true)}
        >
          Commit & Push
        </button>
        <button
          disabled={!ready}
          title="Commit staged changes (⌘↵)"
          className="rounded bg-accent px-2 py-1 text-[11px] font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
          onClick={() => run(false)}
        >
          {busy
            ? "Committing…"
            : stagedCount > 0
              ? `Commit ${stagedCount} file${stagedCount === 1 ? "" : "s"}`
              : "Commit"}
        </button>
      </div>
    </div>
  );
}
