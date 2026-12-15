import { Link, useNavigate, useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { navFor } from '@/app/navigation';
import { PermissionDenied } from '@/components/common/common';
import { isRefusal } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';

export function ComingSoonPage({ title, phase }: { title: string; phase: string }) {
  return (
    <section className="mx-auto max-w-2xl">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{title}</h1>
      <Card>
        <CardHeader>
          <CardTitle>Not built yet</CardTitle>
          <CardDescription>This screen is planned for {phase}.</CardDescription>
        </CardHeader>
      </Card>
    </section>
  );
}

/** Phone "More" tab: every destination that does not fit in the bottom bar. */
export function MorePage() {
  const { me } = useAuth();
  return (
    <section className="mx-auto max-w-2xl">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">More</h1>
      <ul className="grid gap-2">
        {navFor(me?.role).map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link
              to={to}
              className="flex min-h-12 items-center gap-3 rounded-lg border bg-card px-4 text-sm font-medium hover:bg-accent"
            >
              <Icon className="size-5 text-primary" aria-hidden />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <section className="mx-auto max-w-md py-16 text-center">
      <h1 className="mb-2 text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="mb-6 text-[13px] text-ink-3">
        This address does not lead anywhere in GDAS. The link may be old, or a letter may be
        missing. Use the menu or the search at the top to find what you need.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="outline" onClick={() => navigate(-1)}>
          Go back
        </Button>
        <Button asChild>
          <Link to="/">Go to my dashboard</Link>
        </Button>
      </div>
    </section>
  );
}

/** A screen that broke while drawing: what happened, that their data is safe, and how to get going again. */
export function RouteErrorPage() {
  const error = useRouteError();
  // A refusal that reached this far is still a refusal, not a broken screen: explain it and offer a way back.
  if (isRefusal(error)) return <PermissionDenied />;
  const stale =
    error instanceof Error && /dynamically imported module|Loading chunk/i.test(error.message);
  return (
    <section className="mx-auto max-w-md py-16 text-center">
      <h1 className="mb-2 text-2xl font-semibold tracking-tight">
        {stale ? 'GDAS has been updated' : 'This screen stopped working'}
      </h1>
      <p className="mb-6 text-[13px] text-ink-3">
        {stale
          ? 'A newer version is ready. Refresh to load it; nothing you saved is lost.'
          : 'Nothing you saved is lost. Refresh the page to try again. If it happens again, go to your dashboard and tell your administrator what you were doing.'}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={() => window.location.reload()}>Refresh</Button>
        <Button asChild variant="outline">
          <a href="/">Go to my dashboard</a>
        </Button>
      </div>
    </section>
  );
}
