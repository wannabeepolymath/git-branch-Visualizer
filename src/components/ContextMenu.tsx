import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

export interface MenuItem {
  label: string;
  danger?: boolean;
  /** Right-aligned hint, e.g. "current". */
  meta?: string;
  /** Draws a rule above the item. */
  divider?: boolean;
  onClick: () => void;
}

/** Close on Escape or on mousedown outside `ref`. */
export function useDismiss(ref: RefObject<HTMLElement | null>, onClose: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [ref, onClose]);
}

/** Fixed-position popup clamped to the viewport, dismissed on click-away/Escape. */
function Popup({
  x,
  y,
  w,
  onClose,
  children,
}: {
  x: number;
  y: number;
  w: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  useDismiss(ref, onClose);
  useLayoutEffect(() => {
    if (ref.current) setH(ref.current.offsetHeight);
  }, [children]);
  const left = Math.max(4, Math.min(x, window.innerWidth - w - 4));
  const top = Math.max(4, Math.min(y, window.innerHeight - h - 4));
  return (
    <div ref={ref} className="menu" style={{ position: "fixed", zIndex: 50, left, top, width: w }}>
      {children}
    </div>
  );
}

export function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}) {
  return (
    <Popup x={x} y={y} w={232} onClose={onClose}>
      {items.map((it) => (
        <div key={it.label}>
          {it.divider && <div className="menuLine" />}
          <button
            className={`choice ${it.danger ? "red" : ""}`}
            onClick={() => {
              onClose();
              it.onClick();
            }}
          >
            <span className="ellipsis grow">{it.label}</span>
            {it.meta && <span className="meta">{it.meta}</span>}
          </button>
        </div>
      ))}
    </Popup>
  );
}

/**
 * Inline prompt/confirm popover. `onConfirm` may reject — the error string is
 * shown inside the popover (e.g. "branch not merged" from delete_branch).
 */
export function PromptPopover({
  x,
  y,
  title,
  withInput = false,
  initial = "",
  placeholder,
  confirmLabel,
  danger = false,
  onConfirm,
  onClose,
}: {
  x: number;
  y: number;
  title: string;
  withInput?: boolean;
  initial?: string;
  placeholder?: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: (value: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = () => {
    const v = value.trim();
    if (withInput && !v) {
      setError("Name is required");
      return;
    }
    setBusy(true);
    setError(null);
    onConfirm(v)
      .then(onClose)
      .catch((e: unknown) => {
        setError(String(e));
        setBusy(false);
      });
  };

  return (
    <Popup x={x} y={y} w={260} onClose={onClose}>
      <div className="form" style={{ padding: 9, gap: 10 }}>
        <h3>{title}</h3>
        {withInput && (
          <input
            autoFocus
            className="field"
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
          />
        )}
        {error && (
          <p className="red small whitespace-pre-wrap select-text" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            disabled={busy}
            className={`btn ${danger ? "danger" : "primary"}`}
            onClick={submit}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </Popup>
  );
}

/** Centered dialog over the whole window (the prototype's overlay layer). */
export function Dialog({
  title,
  big = false,
  onClose,
  children,
}: {
  title: ReactNode;
  big?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);
  return createPortal(
    <div className="overlay">
      <div ref={ref} role="dialog" aria-modal="true" className={`dialog ${big ? "big" : ""}`}>
        <div className="bar rule">
          <h2 className="ellipsis">{title}</h2>
          <button className="ib sm" aria-label="Close" title="Close" onClick={onClose}>
            <Icon name="x" size={15} />
          </button>
        </div>
        <div className="dialogbody scroll">{children}</div>
      </div>
    </div>,
    document.querySelector(".window") ?? document.body,
  );
}
