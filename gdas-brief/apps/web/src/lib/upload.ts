import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';

export interface UploadedFile {
  id: string;
  key: string;
  originalName: string | null;
  mimeType: string;
}

/**
 * The upload dance (docs/06 files): ask the API where to put the file, PUT the bytes straight to storage,
 * then tell the API it is done so it can check and resize the file.
 */
export async function uploadFile(file: File, purpose: string): Promise<UploadedFile> {
  const presign = await apiFetch<{
    key: string;
    uploadUrl: string;
    headers: Record<string, string>;
  }>('/files/presign', {
    method: 'POST',
    body: { purpose, mimeType: file.type, sizeBytes: file.size, originalName: file.name },
  });
  const put = await fetch(presign.uploadUrl, {
    method: 'PUT',
    headers: presign.headers,
    body: file,
  });
  if (!put.ok)
    throw new Error('The file could not be uploaded. Check your connection and try again.');
  return apiFetch<UploadedFile>('/files/confirm', { method: 'POST', body: { key: presign.key } });
}

export function useUploader(purpose: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File): Promise<UploadedFile | null> => {
    setBusy(true);
    setError(null);
    try {
      return await uploadFile(file, purpose);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The upload failed.');
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { upload, busy, error };
}
