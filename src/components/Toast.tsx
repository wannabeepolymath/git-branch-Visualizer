import { useCallback, useRef, useState } from "react";

export function useToast(): { toast: string | null; show: (msg: string) => void } {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);
  return { toast, show };
}

/** Copy to the clipboard; toast `ok` once it's there, or why it isn't. */
export function copyText(text: string, ok: string, onToast: (msg: string) => void): void {
  navigator.clipboard.writeText(text).then(
    () => onToast(ok),
    (e: unknown) => onToast(`Couldn't copy: ${String(e)}`),
  );
}

export function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="toast" role="status">
      {message}
    </div>
  );
}
