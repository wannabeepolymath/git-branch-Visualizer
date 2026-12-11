// File rows and diffs shared by History, Changes, Compare and Reviews.
import type { ReactNode } from "react";
import { DIFF_TRUNCATED, type FileChange } from "../lib/ipc";

export function statusColor(status: string): string {
  switch (status.charAt(0)) {
    case "A":
      return "text-add";
    case "D":
      return "text-del";
    case "M":
      return "text-mod";
    case "R":
    case "C":
      return "text-ren";
    case "?":
      return "text-add"; // untracked (new file)
    case "U":
      return "text-warn"; // merge conflict
    default:
      return "text-muted";
  }
}

export function FileRow({
  f,
  actions,
  actionsVisible,
  onToggleDiff,
}: {
  f: FileChange;
  actions?: ReactNode;
  actionsVisible?: boolean; // keep actions shown even without hover (confirm armed)
  onToggleDiff?: () => void;
}) {
  return (
    <div
      className={`group flex items-center gap-1.5 py-px text-[11px] ${
        onToggleDiff ? "cursor-pointer" : ""
      }`}
      onClick={onToggleDiff}
    >
      <span className={`w-3 shrink-0 text-center font-mono font-semibold ${statusColor(f.status)}`}>
        {f.status.charAt(0)}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted" title={f.path}>
        {f.path}
      </span>
      {actions && (
        <span
          className={`flex shrink-0 items-center gap-1 ${
            actionsVisible ? "" : "opacity-0 group-hover:opacity-100"
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {actions}
        </span>
      )}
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
    <button
      title={title}
      onClick={onClick}
      className={`rounded px-1 text-[10px] leading-[15px] ${
        danger ? "text-del hover:bg-del/10" : "text-muted hover:bg-hover"
      }`}
    >
      {label}
    </button>
  );
}

function diffLineClass(ln: string): string {
  if (ln === DIFF_TRUNCATED) return "text-faint";
  if (ln.startsWith("@@")) return "text-accent";
  if (ln.startsWith("+++") || ln.startsWith("---")) return "text-faint";
  if (/^(diff |index |new file|deleted file|rename |similarity |Binary )/.test(ln))
    return "text-faint";
  if (ln.startsWith("+")) return "text-add";
  if (ln.startsWith("-")) return "text-del";
  return "text-muted";
}

// The backend sends at most 600 lines, ending in DIFF_TRUNCATED when it cut more.
export function DiffView({ text }: { text: string | null }) {
  if (text === null) return <div className="py-1 pl-5 text-[11px] text-faint">Loading diff…</div>;
  if (text.trim() === "")
    return <div className="py-1 pl-5 text-[11px] text-faint">No textual changes</div>;
  return (
    <pre className="mt-0.5 mb-1 ml-5 overflow-x-auto rounded border border-edge bg-surface px-2 py-1 font-mono text-[10.5px] leading-[15px] select-text">
      {text.split("\n").map((ln, i) => (
        <div key={i} className={diffLineClass(ln)}>
          {ln || " "}
        </div>
      ))}
    </pre>
  );
}
