import { useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { ApiError } from '../api';

export function Field({
  label,
  hint,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      {hint && (
        <small id={`${id}-hint`} className="hint">
          {hint}
        </small>
      )}
    </div>
  );
}

const FRIENDLY: Partial<Record<string, string>> = {
  INSUFFICIENT_STOCK: 'There is not enough stock for this change.',
  UNAUTHENTICATED: 'Please sign in again.',
  FORBIDDEN: 'Your role does not allow this.',
  PRECONDITION_FAILED: 'Someone else changed this item. Close, reload and try again.',
  NETWORK: 'Cannot reach the server. Check your connection.',
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'INSUFFICIENT_STOCK') {
      const d = err.details as { available?: number } | undefined;
      return `Not enough stock: only ${d?.available ?? 0} available.`;
    }
    if (err.code === 'VALIDATION_FAILED' && Array.isArray(err.details)) {
      const first = err.details[0] as { path?: string; message?: string } | undefined;
      if (first?.message) return `${first.path ? `${first.path}: ` : ''}${first.message}`;
    }
    return FRIENDLY[err.code] ?? err.message;
  }
  return err instanceof Error ? err.message : 'Something went wrong';
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p className="error" role="alert">
      {errorMessage(error)}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Loading() {
  return (
    <p className="muted" aria-live="polite">
      Loading…
    </p>
  );
}

/** Accessible modal dialog built on the native <dialog> element. */
export function Dialog({
  title,
  open,
  onClose,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal?.();
    if (!open && el.open) el.close?.();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} onCancel={onClose}>
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      {open && children}
    </dialog>
  );
}
