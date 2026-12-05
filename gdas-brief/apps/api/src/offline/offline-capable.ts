import { SetMetadata } from '@nestjs/common';

export const OFFLINE_CAPABLE = 'gdas:offline-capable';

/**
 * Marks a route a farm manager or supply officer may record without signal (D37): the phone keeps the entry and sends it
 * later with an `X-Offline-Entry` header. Only routes that record something that already happened, against records that
 * already exist, belong here. Anything needing a live check (stock at the till, credit, a safety check) does not.
 */
export const OfflineCapable = () => SetMetadata(OFFLINE_CAPABLE, true);
