import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';

/** A native dialog with free content: a sheet from the bottom on phones, a centred card from 640 px. */
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close();
      else d.removeAttribute('open');
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto mb-0 max-h-[92dvh] w-full max-w-none rounded-t-[22px] border-0 bg-surface p-0 text-ink shadow-[var(--shadow-lg)] backdrop:bg-[rgba(13,16,12,.38)] backdrop:backdrop-blur-[2px] sm:mb-auto sm:w-[min(36rem,calc(100vw-2rem))] sm:rounded-[20px]"
    >
      {open && (
        <div className="grid gap-4 p-[22px] pb-[calc(22px+env(safe-area-inset-bottom))]">
          <div className="-mr-2 -mt-2 flex items-start justify-between gap-3">
            <h2 className="pt-2 text-lg font-semibold tracking-[-0.01em]">{title}</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="grid size-11 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
