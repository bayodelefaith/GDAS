import { Link, useNavigate } from 'react-router';
import { Bell } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/form';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { apiFetch } from '@/lib/api-client';
import { dateTime } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { useUrlState } from '@/lib/url-state';

/** The bell in the header: a link to the inbox with the unread count, refreshed every minute. */
export function NotificationBell({ className }: { className?: string } = {}) {
  const q = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => apiFetch<{ unread: number }>('/notifications/unread-count'),
    refetchInterval: 60_000,
  });
  const n = q.data?.unread ?? 0;
  return (
    <Link
      to="/notifications"
      className={cn('relative flex size-11 items-center justify-center rounded-full', className)}
      aria-label={n > 0 ? `Notifications, ${n} unread` : 'Notifications'}
      title="Notifications"
    >
      <Bell className="size-5" aria-hidden />
      {n > 0 && (
        <span aria-hidden className="count-dot absolute -right-1 -top-1">
          {n > 99 ? '99+' : n}
        </span>
      )}
    </Link>
  );
}

interface Notice {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  readAt: string | null;
  createdAt: string;
}
const tone = (s: Notice['severity']) =>
  s === 'CRITICAL' ? 'bad' : s === 'WARNING' ? 'warn' : 'info';
const SEVERITY_WORD = { INFO: 'Info', WARNING: 'Warning', CRITICAL: 'Urgent' } as const;

export function NotificationsPage() {
  const [page, setPage] = useUrlState('page', 1);
  const [unreadOnly, setUnreadOnly] = useUrlState('unreadOnly', false);
  const navigate = useNavigate();
  const list = useGet<Page<Notice> & { unread: number }>('/notifications', {
    page,
    pageSize: 25,
    unread: unreadOnly ? 'true' : undefined,
  });
  const read = useAction<unknown, Notice>((n) => ({ path: `/notifications/${n.id}/read` }), {
    invalidate: ['/notifications', 'notifications'],
  });
  const readAll = useAction<unknown, void>(() => ({ path: '/notifications/read-all' }), {
    invalidate: ['/notifications', 'notifications'],
  });
  const open = (n: Notice) => {
    if (!n.readAt) read.mutate(n);
    if (n.link) void navigate(n.link);
  };
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Notifications"
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/notifications/preferences">Settings</Link>
            </Button>
            <Button
              variant="outline"
              disabled={!list.data?.unread || readAll.isPending}
              onClick={() => readAll.mutate()}
            >
              Mark all as read
            </Button>
          </>
        }
      />
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={unreadOnly}
          onChange={(e) => {
            setUnreadOnly(e.target.checked);
            setPage(1);
          }}
        />
        Show unread only
      </label>
      <ErrorNote error={list.error ?? read.error ?? readAll.error} />
      {list.isLoading ? (
        <Loading />
      ) : !list.data?.items.length ? (
        <Empty
          title="You are all caught up"
          hint="Alerts and requests for you will show up here."
        />
      ) : (
        <>
          <ul className="grid gap-2">
            {list.data.items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => open(n)}
                  className={`grid w-full gap-1 rounded-lg border p-3 text-left hover:bg-accent/40 ${n.readAt ? 'bg-background' : 'bg-card font-medium'}`}
                >
                  <span className="flex items-center gap-2">
                    {!n.readAt && <Badge tone="info">New</Badge>}
                    <Badge tone={tone(n.severity)}>{SEVERITY_WORD[n.severity]}</Badge>
                    <span>{n.title}</span>
                  </span>
                  <span className="text-sm font-normal text-muted-foreground">{n.body}</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {dateTime(n.createdAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

interface Pref {
  type: string;
  label: string;
  channels: ('EMAIL' | 'IN_APP')[];
  email: boolean;
  inApp: boolean;
  digest: boolean;
  mandatory: boolean;
}

/** Choose how each kind of alert reaches you. Some cannot be switched off for your role. */
export function NotificationPreferencesPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Notification settings"
        back={{ to: '/notifications', label: 'Notifications' }}
        description="Choose how you hear about each thing. In the app is always the quickest."
      />
      <NotificationPreferencesList />
    </div>
  );
}

/** The list of alert kinds with their channels: on its own page and in Account and security. */
export function NotificationPreferencesList() {
  const q = useGet<{ items: Pref[] }>('/notifications/preferences');
  const save = useAction<unknown, { type: string; email?: boolean; inApp?: boolean }>(
    (v) => ({ path: '/notifications/preferences', method: 'PUT', body: v }),
    { invalidate: ['/notifications/preferences'] },
  );
  return (
    <>
      <ErrorNote error={q.error ?? save.error} />
      {q.isLoading ? (
        <Loading />
      ) : (
        <ul className="grid gap-2">
          {q.data?.items.map((p) => (
            <li
              key={p.type}
              className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-[1fr_auto] sm:items-center"
            >
              <span className="text-sm font-medium">
                {p.label}
                {p.mandatory && (
                  <span className="block text-xs font-normal text-muted-foreground">
                    Always on for your role
                  </span>
                )}
              </span>
              <span className="flex gap-4 text-sm">
                {p.channels.includes('IN_APP') && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`${p.label}: in the app`}
                      checked={p.inApp}
                      disabled={p.mandatory || save.isPending}
                      onChange={(e) => save.mutate({ type: p.type, inApp: e.target.checked })}
                    />
                    In the app
                  </label>
                )}
                {p.channels.includes('EMAIL') && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`${p.label}: by email`}
                      checked={p.email}
                      disabled={p.mandatory || save.isPending}
                      onChange={(e) => save.mutate({ type: p.type, email: e.target.checked })}
                    />
                    By email
                  </label>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
