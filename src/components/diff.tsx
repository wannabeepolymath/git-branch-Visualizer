// File rows and diffs shared by History, Changes, Compare and Reviews.
import { memo, type ReactNode } from "react";
import type { FileChange } from "../lib/ipc";
import { parseDiff } from "../lib/parseDiff";

/** Status letter tone: added green, deleted/conflicted red, renamed pink, else orange. */
export function statusColor(status: string): string {
  switch (status.charAt(0)) {
    case "A":
    case "?": // untracked (new file)
      return "green";
    case "D":
    case "U": // merge conflict
      return "red";
    case "R":
    case "C":
      return "text-ren";
    default:
      return "orange";
  }
}

/** "+12 −3" line counts; null counts (binary) show nothing. */
export function Stat({ add, del }: { add: number | null; del: number | null }) {
  if (add === null || del === null) return null;
  return (
    <span className="stat">
      <span className={add ? "green" : "meta"}>+{add}</span>
      <span className={del ? "red" : "meta"}>−{del}</span>
    </span>
  );
}

export function FileRow({
  f,
  selected = false,
  stat,
  actions,
  actionsVisible,
  statusLast,
  onToggleDiff,
}: {
  f: FileChange;
  selected?: boolean;
  /** Line counts shown after the path. */
  stat?: ReactNode;
  actions?: ReactNode;
  actionsVisible?: boolean; // keep actions shown even without hover (confirm armed)
  /** Status letter at the row's end, after the actions (the Changes list). */
  statusLast?: boolean;
  onToggleDiff?: () => void;
}) {
  const parts = f.path.split("/");
  const name = parts.pop();
  const letter = <span className={`fstatus ${statusColor(f.status)}`}>{f.status.charAt(0)}</span>;
  return (
    <div className={`file-row group ${selected ? "selected" : ""}`}>
      <button className="grow" title={f.path} aria-label={f.path} onClick={onToggleDiff}>
        {!statusLast && letter}
        <span className="path ellipsis">
          {name} <span className="directory">{parts.join("/")}</span>
        </span>
        {stat}
      </button>
      {actions && (
        <span
          className={`shrink-0 items-center gap-0.5 ${
            actionsVisible
              ? "flex"
              : statusLast // out of the layout while hidden, so the name gets the width
                ? "hidden group-hover:flex group-focus-within:flex"
                : "flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
          }`}
        >
          {actions}
        </span>
      )}
      {statusLast && letter}
    </div>
  );
}

export function ActBtn({
  label,
  title,
  onClick,
  danger,
}: {
  label: string;
  title: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button title={title} onClick={onClick} className={`btn tight ${danger ? "red" : ""}`}>
      {label}
    </button>
  );
}

// The backend sends at most 600 lines, ending in DIFF_TRUNCATED when it cut more.
export const DiffView = memo(function DiffView({ text }: { text: string | null }) {
  if (text === null) return <div className="blank">Loading diff…</div>;
  const hunks = parseDiff(text);
  if (hunks.length === 0) return <div className="blank">No textual changes</div>;
  return (
    <div className="select-text">
      {hunks.map((h, i) => (
        <div key={i} className="hunk">
          {h.head && (
            <div className="hunkhead">
              <code className="ellipsis">{h.head}</code>
            </div>
          )}
          <div className="codeblock">
            {h.lines.map((l, j) => (
              <div
                key={j}
                className={`codeLine ${l.kind === "+" ? "inserted" : l.kind === "-" ? "removed" : ""}`}
              >
                <span className="ln">{l.old}</span>
                <span className="ln">{l.neu}</span>
                <span className="sign">{l.kind === "meta" ? "" : l.kind}</span>
                <code className={l.kind === "meta" ? "meta" : undefined}>{l.text}</code>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
});
