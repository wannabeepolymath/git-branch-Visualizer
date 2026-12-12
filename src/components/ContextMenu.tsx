import {
  useEffect,
  useId,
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

// Open layers' Escape handlers, topmost (latest opened) last. One capture-phase
// listener gives Escape to the topmost layer only, so a diff dialog over the
// inspector closes alone. A handler returning false passes Escape down.
const escLayers: (() => boolean | void)[] = [];
window.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    for (let i = escLayers.length - 1; i >= 0; i--) {
      if (escLayers[i]() !== false) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
    }
  },
  true,
);

/** Make the caller an Escape layer while `active`; it stacks above earlier ones. */
export function useEscape(onEscape: () => boolean | void, active = true): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active) return;
    // A fixed wrapper, so a re-render (new onEscape) doesn't move the layer.
    const h = () => latest.current();
    escLayers.push(h);
    return () => {
      escLayers.splice(escLayers.indexOf(h), 1);
    };
  }, [active]);
}

/**
 * Close on Escape (topmost layer only) or on mousedown outside `ref`. A press on
 * `anchor` (the button that opened it) is left to that button's click to toggle.
 */
export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  active = true,
  anchor?: Element | null,
): void {
  useEscape(onClose, active);
  useEffect(() => {
    if (!active) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target;
      if (!ref.current || !(t instanceof Node) || ref.current.contains(t) || anchor?.contains(t))
        return;
      onClose();
    };
    // Capture phase: Tauri's drag-region script stops mousedown propagation on the
    // header's empty space, so a bubbling listener never hears those presses.
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [ref, onClose, active, anchor]);
}

/** Fixed-position popup clamped to the viewport, dismissed on click-away/Escape. */
function Popup({
  x,
  y,
  w,
  onClose,
  anchor,
  children,
}: {
  x: number;
  y: number;
  w: number;
  onClose: () => void;
  anchor?: Element | null;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  useDismiss(ref, onClose, true, anchor);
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
  anchor,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
  /** The button that opened the menu; clicking it again should close it. */
  anchor?: Element | null;
}) {
  return (
    <Popup x={x} y={y} w={232} onClose={onClose} anchor={anchor}>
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
  const titleId = useId();
  useDismiss(ref, onClose);
  // Focus moves into the dialog (unless a child autofocused) and back on close.
  useEffect(() => {
    const before = document.activeElement;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  return createPortal(
    <div className="overlay">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`dialog outline-none ${big ? "big" : ""}`}
      >
        <div className="bar rule">
          <h2 id={titleId} className="ellipsis">
            {title}
          </h2>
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
