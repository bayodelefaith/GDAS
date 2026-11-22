import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  FILE_PURPOSES,
  type FilePurpose,
  type FilePurposeRule,
  Role,
} from '@gdas/shared';
import type { Redis } from 'ioredis';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import type { FileObject } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';
import { FILE_STORAGE, type FileStorage } from './file-storage';
import { processImage } from './image';

const UPLOAD_TTL_SECONDS = 15 * 60;
const DOWNLOAD_TTL_SECONDS = 5 * 60;
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

interface PendingUpload {
  userId: string;
  purpose: FilePurpose;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
  entityType?: string;
  entityId?: string;
}

/** True when the bytes really are what the client said (a renamed .exe must not pass as a PDF). */
function magicMatches(mime: string, head: Buffer): boolean {
  switch (mime) {
    case 'application/pdf':
      return head.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      return head[0] === 0x50 && head[1] === 0x4b; // zip
    case 'text/csv':
      return !head.subarray(0, 512).includes(0); // text has no NUL bytes
    default:
      return true; // images are validated by decoding them
  }
}

const safeName = (n: string) => n.replace(/[^\w.\- ]+/g, '_').slice(0, 120);

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Step 1: the browser asks where to upload. Nothing is stored yet; the intent is remembered for 15 minutes. */
  async presign(user: AuthUser, input: PendingUploadInput) {
    const rule: FilePurposeRule = FILE_PURPOSES[input.purpose];
    const now = new Date();
    const key = `${input.purpose}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}`;
    const uploadKey = `${key}.upload`;
    const pending: PendingUpload = {
      userId: user.id,
      purpose: input.purpose,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      originalName: safeName(input.originalName),
      entityType: input.entityType,
      entityId: input.entityId,
    };
    await this.redis.set(
      `gdas:upload:${uploadKey}`,
      JSON.stringify(pending),
      'EX',
      UPLOAD_TTL_SECONDS,
    );
    const put = await this.storage.presignPut(
      uploadKey,
      input.mimeType,
      input.sizeBytes,
      UPLOAD_TTL_SECONDS,
    );
    return {
      key: uploadKey,
      uploadUrl: put.url,
      headers: put.headers,
      expiresInSeconds: put.expiresInSeconds,
      resize: rule.image,
    };
  }

  /** Step 2: the browser says it finished. We verify the object, resize photos, and only then create the record. */
  async confirm(user: AuthUser, uploadKey: string): Promise<FileObject> {
    const raw = await this.redis.get(`gdas:upload:${uploadKey}`);
    if (!raw)
      throw new AppError(
        ErrorCode.NOT_FOUND,
        'This upload expired or was never started. Please try again.',
      );
    const pending = JSON.parse(raw) as PendingUpload;
    if (pending.userId !== user.id)
      throw new AppError(ErrorCode.FORBIDDEN, 'This upload belongs to someone else.');
    const rule: FilePurposeRule = FILE_PURPOSES[pending.purpose];

    const head = await this.storage.head(uploadKey);
    if (!head) throw new AppError(ErrorCode.INVALID_STATE, 'The file has not finished uploading.');
    if (head.sizeBytes > rule.maxBytes) {
      await this.storage.delete(uploadKey);
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'The uploaded file is too large.');
    }

    const base = uploadKey.replace(/\.upload$/, '');
    const original = await this.storage.get(uploadKey);
    let finalKey: string;
    let mimeType = pending.mimeType;
    let sizeBytes = original.length;

    if (rule.image) {
      let processed;
      try {
        processed = await processImage(original);
      } catch {
        await this.storage.delete(uploadKey);
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That file is not a readable image.');
      }
      finalKey = `${base}.jpg`;
      mimeType = processed.mimeType;
      sizeBytes = processed.main.length;
      await this.storage.put(finalKey, processed.main, mimeType);
      await this.storage.put(`${base}.thumb.jpg`, processed.thumb, 'image/jpeg');
      await this.storage.delete(uploadKey);
    } else {
      if (!magicMatches(pending.mimeType, original)) {
        await this.storage.delete(uploadKey);
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'The file contents do not match its type.');
      }
      finalKey = `${base}.${EXT[pending.mimeType] ?? 'bin'}`;
      await this.storage.put(finalKey, original, mimeType);
      await this.storage.delete(uploadKey);
    }

    const row = await this.prisma.fileObject.create({
      data: {
        key: finalKey,
        bucket: this.env.S3_BUCKET,
        mimeType,
        sizeBytes,
        originalName: pending.originalName,
        uploadedById: user.id,
        entityType: pending.entityType ?? null,
        entityId: pending.entityId ?? null,
        purpose: pending.purpose,
      },
    });
    await this.redis.del(`gdas:upload:${uploadKey}`);
    return row;
  }

  private canAccess(user: AuthUser, file: FileObject): boolean {
    const rule = FILE_PURPOSES[file.purpose as FilePurpose] as FilePurposeRule | undefined;
    if (!rule) return user.role === Role.ADMIN;
    if (rule.access === 'ANY') return true;
    if (user.role === Role.ADMIN) return true;
    if (rule.access === 'ADMIN_ONLY') return false;
    return user.role === Role.OPS_MANAGER || file.uploadedById === user.id;
  }

  async get(user: AuthUser, id: string): Promise<FileObject> {
    const file = await this.prisma.fileObject.findUnique({ where: { id } });
    // 404, not 403: do not reveal that a file exists to someone who may not see it.
    if (!file || !this.canAccess(user, file))
      throw new AppError(ErrorCode.NOT_FOUND, 'File not found.');
    return file;
  }

  /** A short-lived signed link. Sensitive purposes are audited (docs/03 §6: payslip downloads). */
  async downloadUrl(user: AuthUser, id: string, thumb = false) {
    const file = await this.get(user, id);
    const key =
      thumb && FILE_PURPOSES[file.purpose as FilePurpose]?.image
        ? file.key.replace(/\.jpg$/, '.thumb.jpg')
        : file.key;
    const url = await this.storage.presignGet(
      key,
      DOWNLOAD_TTL_SECONDS,
      file.originalName ?? undefined,
    );
    if (FILE_PURPOSES[file.purpose as FilePurpose]?.access === 'ADMIN_ONLY') {
      await this.audit.record({
        action: 'FILE_DOWNLOADED',
        entityType: 'FileObject',
        entityId: id,
        after: { purpose: file.purpose },
      });
    }
    return { url, expiresInSeconds: DOWNLOAD_TTL_SECONDS };
  }

  /** Binds an uploaded file to a business record. Domain modules call this when they save the record. */
  async attach(
    fileIds: string[],
    entityType: string,
    entityId: string,
    user: AuthUser,
    db: Pick<PrismaService, 'fileObject'> = this.prisma,
  ): Promise<void> {
    if (fileIds.length === 0) return;
    const files = await db.fileObject.findMany({ where: { id: { in: fileIds } } });
    if (files.length !== new Set(fileIds).size)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the attached files does not exist.');
    for (const f of files) {
      if (!this.canAccess(user, f))
        throw new AppError(ErrorCode.FORBIDDEN, 'You cannot attach that file.');
      if (f.entityId && (f.entityType !== entityType || f.entityId !== entityId)) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'A file is already attached to another record.',
        );
      }
    }
    await db.fileObject.updateMany({
      where: { id: { in: fileIds } },
      data: { entityType, entityId },
    });
  }
}

export type PendingUploadInput = {
  purpose: FilePurpose;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
  entityType?: string;
  entityId?: string;
};
