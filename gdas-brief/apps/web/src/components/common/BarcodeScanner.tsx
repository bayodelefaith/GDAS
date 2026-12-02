import { Flashlight, FlashlightOff, SwitchCamera } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** The camera picked last on this device, so a phone with several back lenses keeps the one that worked. */
const CAMERA_KEY = 'gdas.scanner.camera';

function rememberedCamera(): string | undefined {
  try {
    return localStorage.getItem(CAMERA_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function remember(deviceId: string) {
  try {
    localStorage.setItem(CAMERA_KEY, deviceId);
  } catch {
    // Private browsing: nothing to remember, the scanner still works.
  }
}

/** Plain-English reason for a camera failure, with what to do about it. */
export function cameraProblem(error: unknown): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access is blocked. Allow camera access for this site in your browser settings, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found on this device.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is in use by another app. Close it and try again.';
    default:
      return 'The camera could not be opened.';
  }
}

const NO_PICTURE =
  'The camera has not shown a picture. Allow camera access for this site in your browser settings, or try another camera.';

/**
 * Reads a barcode with the device camera (ZXing). A keyboard scanner keeps working as before; this is for a phone or a
 * tablet with no scanner attached. The library is loaded only when the camera is opened, so screens start fast.
 *
 * Phones only allow the camera on https pages (or localhost), a permission prompt can be left unanswered, and some
 * phones hand back a lens with no picture. So: if no picture arrives within `timeoutMs` the sheet says why, there is
 * always a box to type the code, and a phone with more than one camera can switch between them.
 */
export function BarcodeScanner({
  onCode,
  onCancel,
  timeoutMs = 5000,
}: {
  onCode: (code: string) => void;
  onCancel: () => void;
  timeoutMs?: number;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [fatal, setFatal] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | undefined>(rememberedCamera);
  const [torch, setTorch] = useState<{ on: boolean; set: (on: boolean) => Promise<void> } | null>(
    null,
  );
  const [typed, setTyped] = useState('');
  const codeId = useId();

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;

    const start = async () => {
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        setProblem(
          'The camera needs a secure (https) address. Open GDAS from its https link, or type the code instead.',
        );
        setFatal(true);
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem('This device cannot open the camera from this page. Type the code instead.');
        setFatal(true);
        return;
      }
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (cancelled || !video.current) return;
        const reader = new BrowserMultiFormatReader();
        const constraints: MediaStreamConstraints = {
          audio: false,
          video: deviceId
            ? { deviceId: { exact: deviceId } }
            : { facingMode: { ideal: 'environment' } },
        };
        watchdog = setTimeout(() => {
          if (!cancelled && !(video.current && video.current.videoWidth > 0))
            setProblem(NO_PICTURE);
        }, timeoutMs);
        const controls = await reader.decodeFromConstraints(
          constraints,
          video.current,
          (result) => {
            if (result && !cancelled) {
              cancelled = true;
              controls.stop();
              onCode(result.getText());
            }
          },
        );
        stop = () => controls.stop();
        if (cancelled) {
          controls.stop();
          return;
        }
        const switchTorch = controls.switchTorch;
        if (switchTorch) setTorch({ on: false, set: (on) => switchTorch(on) });
        // Labels and the full list only arrive once the camera has been allowed.
        const list = await BrowserMultiFormatReader.listVideoInputDevices().catch(
          () => [] as MediaDeviceInfo[],
        );
        if (!cancelled) setCameras(list);
      } catch (e) {
        if (cancelled) return;
        clearTimeout(watchdog);
        // A remembered camera that has gone away: forget it and fall back to "the back camera".
        if (deviceId && e instanceof Error && e.name === 'OverconstrainedError') {
          try {
            localStorage.removeItem(CAMERA_KEY);
          } catch {
            // ignore
          }
          setDeviceId(undefined);
          return;
        }
        setProblem(cameraProblem(e));
        setFatal(true);
      }
    };

    // Start once the sheet has been shown: a video attached while its dialog is still closed may never draw.
    const frame =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => void start())
        : (setTimeout(() => void start(), 0) as unknown as number);
    return () => {
      cancelled = true;
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      clearTimeout(watchdog);
      stop?.();
    };
  }, [onCode, deviceId, timeoutMs]);

  const nextCamera = () => {
    if (cameras.length < 2) return;
    const at = cameras.findIndex((c) => c.deviceId === deviceId);
    const next = cameras[(at + 1) % cameras.length]!;
    remember(next.deviceId);
    setProblem(null);
    setTorch(null);
    setDeviceId(next.deviceId);
  };

  const submitTyped = (e: FormEvent) => {
    e.preventDefault();
    const code = typed.trim();
    if (code) onCode(code);
  };

  return (
    <div className="grid gap-3">
      {problem && (
        <p role="alert" className="rounded-[10px] bg-bad-bg px-3 py-2 text-sm text-bad-fg">
          {problem}
        </p>
      )}
      {!fatal && (
        <>
          <video
            ref={video}
            className="aspect-video w-full rounded-[12px] bg-black object-cover"
            muted
            playsInline
            autoPlay
          />
          <p className="text-sm text-ink-2">Hold the barcode in front of the camera.</p>
          {(cameras.length > 1 || torch) && (
            <div className="flex flex-wrap gap-2">
              {cameras.length > 1 && (
                <Button type="button" variant="outline" onClick={nextCamera}>
                  <SwitchCamera aria-hidden /> Switch camera
                </Button>
              )}
              {torch && (
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={torch.on}
                  onClick={() => {
                    const on = !torch.on;
                    void torch.set(on).then(
                      () => setTorch({ ...torch, on }),
                      () => setTorch(null),
                    );
                  }}
                >
                  {torch.on ? <FlashlightOff aria-hidden /> : <Flashlight aria-hidden />}
                  {torch.on ? 'Light off' : 'Light on'}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      <form onSubmit={submitTyped} className="grid gap-1.5">
        <label htmlFor={codeId} className="text-[13px] font-medium">
          Type the code instead
        </label>
        <div className="flex gap-2">
          <Input
            id={codeId}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            inputMode="numeric"
            autoComplete="off"
            placeholder="Barcode number"
            className="flex-1"
          />
          <Button type="submit" variant="outline" disabled={!typed.trim()}>
            Use code
          </Button>
        </div>
      </form>
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
