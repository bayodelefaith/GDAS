import { uploadFile } from '@/lib/upload';
import type { Me } from '@/lib/auth';
import { type OutboxEntry, type OutboxFile, addToOutbox, outboxEntries } from './outbox';

/** What a field-mode save hands back when it was kept on the phone instead of reaching the server. */
export interface Queued {
  /** A name no server answer uses (some answers carry `queued: true` for an email that is waiting to go). */
  readonly keptOnPhone: true;
  readonly id: string;
  /** How many of this person's entries are now waiting, this one included. */
  readonly waiting: number;
}
export const isQueued = (v: unknown): v is Queued =>
  typeof v === 'object' && v !== null && (v as { keptOnPhone?: unknown }).keptOnPhone === true;

/** A photo picked on the form but not uploaded yet (no signal when it was taken). */
export interface PendingFile {
  key: string;
  file: File;
}

/** The phone's record of pending photos for one body field, ready for the outbox. */
export function pendingFiles(
  field: string,
  purpose: string,
  pending: PendingFile[] | File | null | undefined,
): OutboxFile[] {
  if (!pending) return [];
  const list = pending instanceof File ? [pending] : pending.map((p) => p.file);
  return list.map((f) => ({
    field,
    multiple: !(pending instanceof File),
    purpose,
    name: f.name,
    type: f.type,
    blob: f,
  }));
}

/**
 * Uploads the photos still on the phone and puts their ids into the body. `onUploaded` is told after each one, so a
 * later attempt (from the outbox) never uploads the same photo twice.
 */
export async function attachFiles(
  body: Record<string, unknown> | undefined,
  files: OutboxFile[],
  onUploaded?: (files: OutboxFile[]) => Promise<void> | void,
): Promise<Record<string, unknown> | undefined> {
  if (files.length === 0) return body;
  const done = [...files];
  for (let i = 0; i < done.length; i++) {
    const f = done[i]!;
    if (f.uploadedId) continue;
    const up = await uploadFile(new File([f.blob], f.name, { type: f.type }), f.purpose);
    done[i] = { ...f, uploadedId: up.id };
    await onUploaded?.(done);
  }
  const next: Record<string, unknown> = { ...body };
  for (const f of done) {
    if (f.multiple)
      next[f.field] = [...((next[f.field] as string[] | undefined) ?? []), f.uploadedId!];
    else next[f.field] = f.uploadedId;
  }
  return next;
}

/** Keeps a save on the phone to be sent when there is signal (D37). */
export async function queueEntry(
  me: Me,
  entry: Pick<OutboxEntry, 'id' | 'label' | 'method' | 'path' | 'body' | 'files' | 'invalidate'>,
): Promise<Queued> {
  await addToOutbox({
    ...entry,
    userId: me.id,
    userName: me.name,
    createdAt: new Date().toISOString(),
    state: 'waiting',
    attempts: 0,
  });
  const waiting = outboxEntries().filter((e) => e.userId === me.id && e.state === 'waiting').length;
  return { keptOnPhone: true, id: entry.id, waiting };
}
