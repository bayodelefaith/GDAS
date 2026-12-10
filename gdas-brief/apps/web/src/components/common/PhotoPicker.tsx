import { Camera, FileText, X } from 'lucide-react';
import { type PointerEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-client';
import { useGet } from '@/lib/query';
import { type UploadedFile, uploadFile, useUploader } from '@/lib/upload';
import type { PendingFile } from '@/offline/queue';

type Purpose =
  | 'advisory-photo'
  | 'farm-photo'
  | 'farm-document'
  | 'supply-photo'
  | 'trip-receipt'
  | 'adjustment-photo'
  | 'grn-photo'
  | 'signature';

/** One uploaded file as a small picture (or a document icon), opening the full file. */
export function FileThumb({
  id,
  name,
  onRemove,
}: {
  id: string;
  name?: string | null;
  onRemove?: () => void;
}) {
  const thumb = useGet<{ url: string }>(`/files/${id}/url`, { thumb: 'true' });
  const full = useGet<{ url: string }>(`/files/${id}/url`);
  const [broken, setBroken] = useState(false);
  const isPdf = (name ?? '').toLowerCase().endsWith('.pdf');
  return (
    <li className="relative size-20 overflow-hidden rounded-[10px] border border-line bg-surface-2">
      <a
        href={full.data?.url}
        target="_blank"
        rel="noopener noreferrer"
        className="grid size-full place-items-center"
        aria-label={`Open ${name ?? 'the file'}`}
      >
        {thumb.data && !isPdf && !broken ? (
          <img
            src={thumb.data.url}
            alt={name ?? 'Photo'}
            className="size-full object-cover"
            onError={() => setBroken(true)}
          />
        ) : (
          <FileText className="size-7 text-ink-3" aria-hidden />
        )}
      </a>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name ?? 'this file'}`}
          className="absolute right-0 top-0 grid size-11 place-items-start justify-end p-1"
        >
          <span className="grid size-6 place-items-center rounded-full bg-dark text-on-dark">
            <X className="size-3.5" aria-hidden />
          </span>
        </button>
      )}
    </li>
  );
}

/** A photo kept on the phone (no signal yet), shown from the phone itself. */
function PendingThumb({ file, onRemove }: { file: File; onRemove: () => void }) {
  const url = useMemo(
    () =>
      file.type.startsWith('image/') && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : null,
    [file],
  );
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return (
    <li className="relative size-20 overflow-hidden rounded-[10px] border border-dashed border-line-2 bg-surface-2">
      {url ? (
        <img src={url} alt={`${file.name}, on this phone`} className="size-full object-cover" />
      ) : (
        <span className="grid size-full place-items-center">
          <FileText className="size-7 text-ink-3" aria-label={`${file.name}, on this phone`} />
        </span>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${file.name}`}
        className="absolute right-0 top-0 grid size-11 place-items-start justify-end p-1"
      >
        <span className="grid size-6 place-items-center rounded-full bg-dark text-on-dark">
          <X className="size-3.5" aria-hidden />
        </span>
      </button>
    </li>
  );
}

/** The photos or files on a saved record (docs/14 A2). */
export function PhotoStrip({
  ids,
  label = 'Photos',
}: {
  ids: string[] | null | undefined;
  label?: string;
}) {
  if (!ids || ids.length === 0) return null;
  return (
    <div className="grid gap-1.5">
      <p className="text-[13px] font-medium">{label}</p>
      <ul className="flex flex-wrap gap-2" aria-label={label}>
        {ids.map((id) => (
          <FileThumb key={id} id={id} />
        ))}
      </ul>
    </div>
  );
}

/**
 * Photos (or files) for a record, before it is saved (docs/14 A2): the camera on a phone, several at once, a thumbnail for
 * each, and remove before saving. Built on the same upload as expense receipts. Hands back the file ids to save with the
 * record.
 */
export function PhotoPicker({
  purpose,
  value,
  onChange,
  label = 'Photos',
  max = 10,
  documents = false,
  pending = [],
  onPending,
}: {
  purpose: Purpose;
  value: string[];
  onChange: (ids: string[]) => void;
  label?: string;
  max?: number;
  /** Also accept PDFs (test results, receipts); the camera is then offered, not forced. */
  documents?: boolean;
  /**
   * Field mode (D37): photos taken without signal are kept on the phone here, and the form hands them to the save, which
   * uploads them when there is signal. Without `onPending` a photo that cannot be uploaded is simply refused.
   */
  pending?: PendingFile[];
  onPending?: (files: PendingFile[]) => void;
}) {
  const id = useId();
  const { upload, busy: uploading, error } = useUploader(purpose);
  const [keeping, setKeeping] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const busy = uploading || keeping;
  const [names, setNames] = useState<Record<string, string>>({});
  const left = max - value.length - pending.length;
  const add = async (files: FileList | null) => {
    if (!files) return;
    const picked = Array.from(files).slice(0, left);
    const done: UploadedFile[] = [];
    const kept: PendingFile[] = [];
    if (onPending) {
      setKeeping(true);
      setPickError(null);
      for (const f of picked) {
        if (!navigator.onLine) {
          kept.push({ key: `${Date.now()}-${kept.length}-${f.name}`, file: f });
          continue;
        }
        try {
          done.push(await uploadFile(f, purpose));
        } catch (e) {
          // No signal: keep it on the phone. Any other refusal (wrong type, too big) is shown.
          if (e instanceof ApiError && !e.isNetwork) {
            setPickError(e.message);
            continue;
          }
          kept.push({ key: `${Date.now()}-${kept.length}-${f.name}`, file: f });
        }
      }
      setKeeping(false);
      if (kept.length) onPending([...pending, ...kept]);
    } else
      for (const f of picked) {
        const u = await upload(f);
        if (u) done.push(u);
      }
    if (done.length) {
      setNames((n) => ({
        ...n,
        ...Object.fromEntries(done.map((d) => [d.id, d.originalName ?? ''])),
      }));
      onChange([...value, ...done.map((d) => d.id)]);
    }
  };
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
      </label>
      {value.length + pending.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={`${label} added`}>
          {value.map((v) => (
            <FileThumb
              key={v}
              id={v}
              name={names[v]}
              onRemove={() => onChange(value.filter((x) => x !== v))}
            />
          ))}
          {pending.map((p) => (
            <PendingThumb
              key={p.key}
              file={p.file}
              onRemove={() => onPending?.(pending.filter((x) => x.key !== p.key))}
            />
          ))}
        </ul>
      )}
      {pending.length > 0 && (
        <p className="text-[12px] text-ink-3">
          {pending.length === 1 ? 'One is' : `${pending.length} are`} kept on this phone and sent
          with the record when there is signal.
        </p>
      )}
      {left > 0 && (
        <span className="relative inline-flex w-fit">
          <Button type="button" variant="outline" disabled={busy} tabIndex={-1} aria-hidden="true">
            <Camera aria-hidden />{' '}
            {busy ? 'Uploading…' : value.length ? 'Add more' : 'Take or add photos'}
          </Button>
          <input
            id={id}
            type="file"
            multiple
            accept={documents ? 'image/*,application/pdf' : 'image/*'}
            {...(documents ? {} : { capture: 'environment' as const })}
            disabled={busy}
            className="absolute inset-0 cursor-pointer opacity-0"
            onChange={(e) => {
              void add(e.target.files);
              e.target.value = '';
            }}
          />
        </span>
      )}
      <p className="text-[12px] text-ink-3">
        {left > 0
          ? `Up to ${max}. JPEG, PNG or WebP${documents ? ', or PDF' : ''}.`
          : `The most is ${max}.`}
      </p>
      {(error ?? pickError) && (
        <p role="alert" className="text-sm text-bad-fg">
          {error ?? pickError}
        </p>
      )}
    </div>
  );
}

/**
 * The receiver signs with a finger on the delivery form (docs/14 A2). Saved as a PNG through the normal upload; hands
 * back the file id, or null when cleared.
 */
export function SignaturePad({
  onChange,
  onPending,
  label = 'Receiver’s signature',
}: {
  onChange: (fileId: string | null) => void;
  /** Field mode (D37): without signal the signature is kept on the phone and sent with the delivery. */
  onPending?: (file: File | null) => void;
  label?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [signed, setSigned] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [keptHere, setKeptHere] = useState(false);
  const { upload, busy, error } = useUploader('signature');

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const g = c.getContext('2d');
    if (!g) return;
    g.scale(ratio, ratio);
    g.lineWidth = 2.5;
    g.lineCap = 'round';
    g.strokeStyle = '#1b1f1a';
  }, []);

  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const clear = () => {
    const c = canvas.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setSigned(false);
    setSavedId(null);
    setKeptHere(false);
    onChange(null);
    onPending?.(null);
  };
  const save = () => {
    const c = canvas.current;
    if (!c) return;
    c.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], 'signature.png', { type: 'image/png' });
      const keep = () => {
        setKeptHere(true);
        setSavedId('kept');
        onPending?.(file);
      };
      if (onPending && !navigator.onLine) return keep();
      if (onPending) {
        try {
          const u = await uploadFile(file, 'signature');
          setSavedId(u.id);
          onChange(u.id);
        } catch (e) {
          if (!(e instanceof ApiError) || e.isNetwork) keep();
        }
        return;
      }
      const u = await upload(file);
      if (u) {
        setSavedId(u.id);
        onChange(u.id);
      }
    }, 'image/png');
  };

  return (
    <div className="grid gap-1.5">
      <p className="text-[13px] font-medium">{label}</p>
      <canvas
        ref={canvas}
        aria-label={`${label}: sign here with a finger`}
        role="img"
        className="h-36 w-full touch-none rounded-[12px] border border-line-2 bg-white"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const g = e.currentTarget.getContext('2d');
          const p = point(e);
          g?.beginPath();
          g?.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const g = e.currentTarget.getContext('2d');
          const p = point(e);
          g?.lineTo(p.x, p.y);
          g?.stroke();
          setSigned(true);
          if (savedId) {
            setSavedId(null);
            setKeptHere(false);
            onChange(null);
            onPending?.(null);
          }
        }}
        onPointerUp={() => {
          drawing.current = false;
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={clear} disabled={!signed || busy}>
          Clear
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={save}
          disabled={!signed || busy || Boolean(savedId)}
        >
          {busy
            ? 'Saving…'
            : keptHere
              ? 'Signature kept on this phone'
              : savedId
                ? 'Signature saved'
                : 'Save signature'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad-fg">
          {error}
        </p>
      )}
    </div>
  );
}
