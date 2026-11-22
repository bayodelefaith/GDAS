import { Link } from 'react-router';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';
import { useGet } from '@/lib/query';

interface Dashboard {
  role: string;
  title: string;
  placeholder: boolean;
  tiles: { key: string; label: string; value: number; link: string }[];
}

/** One dashboard per role (decision D25). Phase 1 shows what exists today; sales, supply and farm tiles come with their modules. */
export function DashboardPage() {
  const { me } = useAuth();
  const { data, isPending, error } = useGet<Dashboard>('/dashboards/me');
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title={data?.title ?? 'Dashboard'}
        description={me ? `Welcome, ${me.name.split(' ')[0]}.` : undefined}
      />
      {isPending && <Loading />}
      <ErrorNote error={error} />
      {data && (
        <>
          <ul className="grid gap-3 sm:grid-cols-3">
            {data.tiles.map((t) => (
              <li key={t.key}>
                <Link to={t.link} className="block h-full">
                  <Card className="h-full transition-colors hover:bg-accent/40">
                    <CardContent className="p-5">
                      <p className="text-3xl font-semibold tabular-nums">{t.value}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{t.label}</p>
                    </CardContent>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
          {data.placeholder && (
            <p className="mt-6 text-sm text-muted-foreground">
              More information will appear here as the other parts of the system are switched on.
            </p>
          )}
        </>
      )}
      {data && data.tiles.length === 0 && <Empty title="Nothing to show yet" />}
    </section>
  );
}
