import { ScanBarcode } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loading } from './common';

const BarcodeScanner = lazy(() =>
  import('./BarcodeScanner').then((m) => ({ default: m.BarcodeScanner })),
);

/**
 * The "Scan a barcode" sheet: a bottom sheet on phones, a dialog on larger screens. The backdrop is not blurred, because
 * some mobile browsers (Safari on iPhone) fail to draw a live video over a blurred backdrop.
 */
export function ScanSheet({
  open,
  onCode,
  onClose,
}: {
  open: boolean;
  onCode: (code: string) => void;
  onClose: () => void;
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
      aria-label="Scan a barcode"
      onCancel={onClose}
      className="m-auto mb-0 max-h-[92dvh] w-full max-w-none rounded-t-[22px] border-0 bg-surface p-0 text-ink shadow-[var(--shadow-lg)] backdrop:bg-[rgba(13,16,12,.55)] sm:mb-auto sm:w-[min(34rem,calc(100vw-2rem))] sm:rounded-[20px]"
    >
      {open && (
        <div className="grid gap-4 p-[22px] pb-[calc(22px+env(safe-area-inset-bottom))]">
          <h2 className="text-lg font-semibold tracking-[-0.01em]">Scan a barcode</h2>
          <Suspense fallback={<Loading label="Opening the camera…" />}>
            <BarcodeScanner onCode={onCode} onCancel={onClose} />
          </Suspense>
        </div>
      )}
    </dialog>
  );
}

/** A camera button plus its sheet, for any product search on a phone. The code is handed back as typed text. */
export function ScanButton({
  onCode,
  label = 'Scan a barcode',
}: {
  onCode: (code: string) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={label}
        title={label}
        className="shrink-0 rounded-[10px]"
        onClick={() => setOpen(true)}
      >
        <ScanBarcode aria-hidden />
      </Button>
      <ScanSheet
        open={open}
        onClose={() => setOpen(false)}
        onCode={(code) => {
          setOpen(false);
          onCode(code);
        }}
      />
    </>
  );
}
