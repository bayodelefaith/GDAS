import { Sprout } from 'lucide-react';
import { Outlet } from 'react-router';

/** Centered card layout for sign-in pages (no navigation). */
export function AuthLayout() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex items-center gap-2 text-lg font-semibold">
        <Sprout className="size-7 text-primary" aria-hidden />
        GDAS Operations
      </div>
      <div className="w-full max-w-sm">
        <Outlet />
      </div>
      <p className="text-center text-xs text-muted-foreground">
        Green Development and Agro-Allied Services Limited. For authorised staff only.
      </p>
    </div>
  );
}
