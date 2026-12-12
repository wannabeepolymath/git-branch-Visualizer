import { useState, type KeyboardEvent } from "react";
import { commitChanges } from "../lib/ipc";
import { ContextMenu } from "./ContextMenu";
import { Icon } from "./Icon";

/**
 * Commit summary + description, Commit (⌘↵) and Commit and push (⇧⌘↵). Mount with
 * `key` = the target (repo + worktree) so each worktree keeps its own draft, saved
 * across restarts as one message ("summary\n\ndescription"). Errors (hooks,
 * signing, rejected push) stay inline until the next attempt.
 */
export function CommitBox({
  repoId,
  worktreePath,
  stagedCount,
  blocked,
  onToast,
  onChanged,
}: {
  repoId: string;
  worktreePath?: string;
  stagedCount: number;
  /** Why committing is impossible right now (e.g. unresolved conflicts), if it is. */
  blocked: string | null;
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
  const key = `bv.draft.${repoId}\n${worktreePath ?? ""}`;
  const [draft] = useState(() => {
    const saved = localStorage.getItem(key) ?? "";
    const cut = saved.indexOf("\n");
    return cut < 0
      ? { summary: saved, desc: "" }
      : { summary: saved.slice(0, cut), desc: saved.slice(cut + 1).replace(/^\n/, "") };
  });
  const [summary, setSummary] = useState(draft.summary);
  const [desc, setDesc] = useState(draft.desc);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const message = summary.trim() + (desc.trim() ? `\n\n${desc.trim()}` : "");
  const stored = (s: string, d: string) => s + (d ? `\n\n${d}` : "");
  const save = (s: string, d: string) => {
    const m = stored(s, d);
    if (m) localStorage.setItem(key, m);
    else localStorage.removeItem(key);
  };
  // After a commit: clear only if the draft is still exactly what was sent. The
  // fields stay editable while committing, and this box may have been remounted
  // (worktree switched away and back) — the saved draft is the latest either way.
  const clearIfUnchanged = (sent: string) => {
    if ((localStorage.getItem(key) ?? "") !== sent) return;
    setSummary("");
    setDesc("");
    save("", "");
  };

  const ready = !busy && !blocked && stagedCount > 0 && summary.trim() !== "";
  const run = (push: boolean) => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const sent = stored(summary, desc);
    commitChanges(repoId, message, push, worktreePath)
      .then((hash) => {
        clearIfUnchanged(sent);
        onToast(push ? `Committed ${hash} and pushed` : `Committed ${hash}`);
      })
      .catch((e: unknown) => {
        const m = String(e);
        // ponytail: the backend's wording marks "commit landed, push didn't"; keep in sync with commit_changes.
        if (m.startsWith("Committed ")) clearIfUnchanged(sent);
        setError(m);
        onToast(m.split("\n")[0]);
      })
      .finally(() => {
        setBusy(false);
        onChanged();
      });
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      run(e.shiftKey);
    }
  };
  const label = busy
    ? "Committing…"
    : blocked
      ? blocked
      : stagedCount === 0
        ? "Stage files to commit"
        : `Commit ${stagedCount} ${stagedCount === 1 ? "file" : "files"}`;

  return (
    <div className="composer topline">
      {error && (
        <p
          role="alert"
          className="red max-h-24 overflow-y-auto font-mono text-[11px] break-words whitespace-pre-wrap select-text"
        >
          {error}
        </p>
      )}
      <label className="row space" htmlFor="commit-summary">
        <strong>Commit message</strong>
        <span className={`hint ${summary.length > 72 ? "orange" : ""}`}>{summary.length}/72</span>
      </label>
      <input
        id="commit-summary"
        className="field"
        value={summary}
        placeholder="Summarize these changes"
        onChange={(e) => {
          setSummary(e.target.value);
          save(e.target.value, desc);
        }}
        onKeyDown={keys}
      />
      <textarea
        className="field"
        value={desc}
        rows={2}
        aria-label="Commit description"
        placeholder="Description (optional)"
        onChange={(e) => {
          setDesc(e.target.value);
          save(summary, e.target.value);
        }}
        onKeyDown={keys}
      />
      <div className="commitaction">
        <button
          disabled={!ready}
          className="btn primary grow"
          title="Commit staged changes (⌘↵)"
          onClick={() => run(false)}
        >
          <Icon name="commit" size={15} />
          <span className="ellipsis">{label}</span>
          <span className="keyhint">⌘ ↵</span>
        </button>
        <button
          className="btn primary"
          title="Commit options"
          aria-label="Commit options"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 232, y: r.top - 92 });
          }}
        >
          <Icon name="down" size={15} />
        </button>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Commit staged files", meta: "⌘ ↵", onClick: () => run(false) },
            { label: "Commit and push", meta: "⇧ ⌘ ↵", onClick: () => run(true) },
          ]}
        />
      )}
    </div>
  );
}
