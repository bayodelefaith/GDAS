import { useEffect, useRef, useState } from 'react';

/**
 * Reads a barcode with the device camera (ZXing). The keyboard scanner keeps working as before; this is for a tablet
 * with no scanner attached. The library is loaded only when the camera is opened, so the till starts fast.
 */
export function BarcodeScanner({
  onCode,
  onCancel,
}: {
  onCode: (code: string) => void;
  onCancel: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setProblem('This device cannot open the camera from this page.');
          return;
        }
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (cancelled || !video.current) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromVideoDevice(undefined, video.current, (result) => {
          if (result && !cancelled) {
            cancelled = true;
            controls.stop();
            onCode(result.getText());
          }
        });
        stop = () => controls.stop();
        if (cancelled) controls.stop();
      } catch {
        setProblem(
          'The camera could not be opened. Allow camera access, or type the code instead.',
        );
      }
    })();
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [onCode]);

  return (
    <div className="grid gap-3">
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : (
        <>
          <video
            ref={video}
            className="aspect-video w-full rounded-md bg-black"
            muted
            playsInline
          />
          <p className="text-sm text-muted-foreground">Hold the barcode in front of the camera.</p>
        </>
      )}
      <button
        type="button"
        className="h-10 rounded-md border px-4 text-sm hover:bg-accent"
        onClick={onCancel}
      >
        Cancel
      </button>
    </div>
  );
}
