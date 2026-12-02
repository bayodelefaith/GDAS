import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BarcodeScanner, cameraProblem } from './BarcodeScanner';

// A fake camera that opens but never shows a picture or a code, unless a test says otherwise.
const camera = vi.hoisted(() => ({
  devices: [] as { deviceId: string; label: string }[],
  constraints: [] as unknown[],
  fail: null as Error | null,
  torch: false,
}));

vi.mock('@zxing/browser', () => ({
  BrowserMultiFormatReader: class {
    static listVideoInputDevices() {
      return Promise.resolve(camera.devices);
    }
    decodeFromConstraints(constraints: unknown) {
      camera.constraints.push(constraints);
      if (camera.fail) return Promise.reject(camera.fail);
      return Promise.resolve({
        stop: vi.fn(),
        ...(camera.torch ? { switchTorch: vi.fn(() => Promise.resolve()) } : {}),
      });
    }
  },
}));

beforeEach(() => {
  camera.devices = [];
  camera.constraints = [];
  camera.fail = null;
  camera.torch = false;
  localStorage.clear();
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn() } });
});
afterEach(() => vi.unstubAllGlobals());

describe('camera scanner', () => {
  it('asks for the back camera and says why when no picture arrives', async () => {
    render(<BarcodeScanner onCode={vi.fn()} onCancel={vi.fn()} timeoutMs={30} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/has not shown a picture/);
    expect(screen.getByRole('alert')).toHaveTextContent(/Allow camera access/);
    expect(camera.constraints[0]).toEqual({
      audio: false,
      video: { facingMode: { ideal: 'environment' } },
    });
  });

  it('always offers typing the code', async () => {
    const onCode = vi.fn();
    render(<BarcodeScanner onCode={onCode} onCancel={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Type the code instead'), '6001234567890');
    await userEvent.click(screen.getByRole('button', { name: 'Use code' }));
    expect(onCode).toHaveBeenCalledWith('6001234567890');
  });

  it('explains a blocked camera and still offers typing', async () => {
    camera.fail = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    render(<BarcodeScanner onCode={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Camera access is blocked/);
    expect(screen.getByLabelText('Type the code instead')).toBeInTheDocument();
  });

  it('switches between cameras and remembers the choice', async () => {
    camera.devices = [
      { deviceId: 'wide', label: 'Back camera' },
      { deviceId: 'ultra', label: 'Back ultra wide camera' },
    ];
    render(<BarcodeScanner onCode={vi.fn()} onCancel={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: /Switch camera/ }));
    await waitFor(() =>
      expect(camera.constraints.at(-1)).toEqual({
        audio: false,
        video: { deviceId: { exact: 'wide' } },
      }),
    );
    expect(localStorage.getItem('gdas.scanner.camera')).toBe('wide');
  });

  it('shows a light button where the phone has a torch', async () => {
    camera.torch = true;
    render(<BarcodeScanner onCode={vi.fn()} onCancel={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: /Light on/ }));
    expect(await screen.findByRole('button', { name: /Light off/ })).toBeInTheDocument();
  });

  it('names common camera failures in plain words', () => {
    const err = (name: string) => Object.assign(new Error(name), { name });
    expect(cameraProblem(err('NotFoundError'))).toMatch(/No camera/);
    expect(cameraProblem(err('NotReadableError'))).toMatch(/in use by another app/);
    expect(cameraProblem(new Error('x'))).toMatch(/could not be opened/);
  });
});
