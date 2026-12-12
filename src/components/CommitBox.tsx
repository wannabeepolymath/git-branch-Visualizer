import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { commitChanges } from "../lib/ipc";
import { ContextMenu } from "./ContextMenu";
import { Icon } from "./Icon";

/**
 * One message box (first line = summary, the rest = body, as in Cursor/VS Code)
 * over Commit (⌘↵) and Commit and push (⇧⌘↵). Mount with `key` = the target (repo
 * + worktree) so each worktree keeps its own draft, saved across restarts. Errors
 * (hooks, signing, rejected push) stay inline until the next attempt.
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
  const [text, setText] = useState(() => localStorage.getItem(key) ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // Grow with the message (CSS caps it), shrink back when it is cleared.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);
  const save = (m: string) => {
    if (m) localStorage.setItem(key, m);
    else localStorage.removeItem(key);
  };
  // After a commit: clear only if the draft is still exactly what was sent. The
  // box stays editable while committing, and may have been remounted (worktree
  // switched away and back) — the saved draft is the latest either way.
  const clearIfUnchanged = (sent: string) => {
    if ((localStorage.getItem(key) ?? "") !== sent) return;
    setText("");
    save("");
  };

  const firstLine = text.trim().split("\n")[0];
  const ready = !busy && !blocked && stagedCount > 0 && firstLine !== "";
  const run = (push: boolean) => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const sent = text;
    commitChanges(repoId, text.trim(), push, worktreePath)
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
    <div className="composer">
      {error && (
        <p
          role="alert"
          className="red max-h-24 overflow-y-auto font-mono text-[11px] break-words whitespace-pre-wrap select-text"
        >
          {error}
        </p>
      )}
      <textarea
        ref={box}
        className="field"
        rows={1}
        value={text}
        aria-label="Commit message"
        placeholder="Message (⌘↵ to commit)"
        title={
          firstLine.length > 72
            ? `Summary line is ${firstLine.length} characters; 72 or fewer reads best`
            : undefined
        }
        onChange={(e) => {
          setText(e.target.value);
          save(e.target.value);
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
          <Icon name="check" size={15} />
          <span className="ellipsis">{label}</span>
        </button>
        <button
          disabled={!ready}
          className="btn primary"
          title="Commit options"
          aria-label="Commit options"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 232, y: r.bottom + 4 });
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
