import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
import { mockApi } from '@/test/mockApi';
import { PhotoPicker } from './PhotoPicker';

afterEach(() => vi.unstubAllGlobals());

function Harness({ onIds }: { onIds: (ids: string[]) => void }) {
  const [ids, setIds] = useState<string[]>([]);
  return (
    <PhotoPicker
      purpose="farm-photo"
      label="Photos of the transplanting"
      value={ids}
      onChange={(v) => {
        setIds(v);
        onIds(v);
      }}
    />
  );
}

describe('the photo picker (docs/14 A2)', () => {
  it('opens the back camera on a phone, uploads each photo, shows it, and can remove it before saving', async () => {
    const user = userEvent.setup({ applyAccept: false });
    let n = 0;
    const calls = mockApi({
      'POST /files/presign': () => ({
        key: `k${++n}`,
        uploadUrl: `/upload/k${n}`,
        headers: { 'Content-Type': 'image/jpeg' },
      }),
      'PUT /upload/:key': {},
      'POST /files/confirm': ({ body }: { body: unknown }) => ({
        id: `file-${(body as { key: string }).key}`,
        key: (body as { key: string }).key,
        originalName: 'leaf.jpg',
        mimeType: 'image/jpeg',
      }),
      'GET /files/:id/url': { url: '/img/x.jpg' },
    });
    const seen: string[][] = [];
    render(
      <Providers>
        <Harness onIds={(v) => seen.push(v)} />
      </Providers>,
    );
    const input = screen.getByLabelText('Photos of the transplanting');
    expect(input).toHaveAttribute('capture', 'environment');
    expect(input).toHaveAttribute('accept', 'image/*');
    await user.upload(input, [
      new File(['a'], 'leaf.jpg', { type: 'image/jpeg' }),
      new File(['b'], 'bed.jpg', { type: 'image/jpeg' }),
    ]);
    await waitFor(() => expect(seen.at(-1)).toEqual(['file-k1', 'file-k2']));
    expect(calls.filter((c) => c.path === '/files/presign').map((c) => c.body)).toEqual([
      expect.objectContaining({ purpose: 'farm-photo', originalName: 'leaf.jpg' }),
      expect.objectContaining({ purpose: 'farm-photo', originalName: 'bed.jpg' }),
    ]);
    const added = await screen.findByRole('list', { name: 'Photos of the transplanting added' });
    expect(added.querySelectorAll('li')).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: /Remove/ })[0]!);
    expect(seen.at(-1)).toEqual(['file-k2']);
  });
});
