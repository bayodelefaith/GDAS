import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { navFor } from '@/app/navigation';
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
  return (
    <section className="mx-auto max-w-md py-16 text-center">
      <h1 className="mb-2 text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="mb-6 text-muted-foreground">
        The page you are looking for does not exist or has moved.
      </p>
      <Button asChild>
        <Link to="/">Go to dashboard</Link>
      </Button>
    </section>
  );
}

export function RouteErrorPage() {
  return (
    <section className="mx-auto max-w-md py-16 text-center">
      <h1 className="mb-2 text-2xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="mb-6 text-muted-foreground">
        Please refresh the page. If it keeps happening, tell your administrator.
      </p>
      <Button onClick={() => window.location.reload()}>Refresh</Button>
    </section>
  );
}
