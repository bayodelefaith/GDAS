/** What a Brevo transactional webhook tells us about one email. */
export interface BrevoEvent {
  providerMessageId: string;
  kind: 'DELIVERED' | 'BOUNCED' | 'COMPLAINT';
  reason: string;
  at: Date | null;
}

/**
 * Reads one Brevo event. Only the outcomes that change a message matter: delivered, a permanent failure (hard bounce,
 * blocked, invalid address) and a spam complaint. Soft bounces and deferrals are retried by Brevo itself.
 */
export function parseBrevoEvent(body: unknown): BrevoEvent | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') return null;
  const id = b['message-id'];
  const event = String(b.event ?? '').toLowerCase();
  if (typeof id !== 'string' || !id) return null;
  const kind =
    event === 'delivered'
      ? 'DELIVERED'
      : event === 'hard_bounce' || event === 'blocked' || event === 'invalid_email'
        ? 'BOUNCED'
        : event === 'spam'
          ? 'COMPLAINT'
          : null;
  if (!kind) return null;
  // Brevo's message id is stored with its angle brackets; accept it either way.
  const providerMessageId = id.startsWith('<') ? id : `<${id}>`;
  const ts = Number(b.ts_event ?? b.ts);
  return {
    providerMessageId,
    kind,
    reason: typeof b.reason === 'string' && b.reason ? b.reason : event.replace('_', ' '),
    at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : null,
  };
}
