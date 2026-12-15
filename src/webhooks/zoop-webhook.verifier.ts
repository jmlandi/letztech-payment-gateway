import { PaymentStatus } from '../domain/state-machine/allowed-transitions';

/**
 * Zoop webhook event type → the payment status it moves us to, and the
 * transaction statuses Zoop itself must report for that move to be real.
 *
 * Zoop does not sign its webhooks, so the payload is only ever treated as a
 * hint that "something changed on transaction X". The transition happens only
 * if a fresh GET of that transaction from Zoop (over our authenticated mTLS
 * connection) reports one of `zoopStatuses`. A forged POST can therefore at
 * most make us re-read a transaction; it can never invent a capture.
 */
export const ZOOP_EVENT_RULES: Record<string, { target: PaymentStatus; zoopStatuses: readonly string[] }> = {
  'transaction.authorized': { target: PaymentStatus.AUTHORIZED, zoopStatuses: ['pre_authorized'] },
  'transaction.paid': { target: PaymentStatus.CAPTURED, zoopStatuses: ['succeeded'] },
  'transaction.succeeded': { target: PaymentStatus.CAPTURED, zoopStatuses: ['succeeded'] },
  'transaction.failed': { target: PaymentStatus.REFUSED, zoopStatuses: ['failed'] },
  'transaction.reversed': { target: PaymentStatus.CANCELLED, zoopStatuses: ['reversed', 'canceled', 'voided'] },
  'transaction.charged_back': { target: PaymentStatus.CHARGEBACK, zoopStatuses: ['charged_back'] },
  'transaction.refunded': { target: PaymentStatus.REFUNDED, zoopStatuses: ['refunded', 'reversed'] },
  'transaction.expired': { target: PaymentStatus.EXPIRED, zoopStatuses: ['canceled', 'failed', 'expired'] },
  'receivable.paid': { target: PaymentStatus.SETTLED, zoopStatuses: ['succeeded'] },
};

export type ZoopWebhookDecision =
  | { action: 'transition'; target: PaymentStatus }
  | { action: 'ignore'; reason: 'unmapped_event' | 'status_mismatch' };

/** Decides what a webhook may do, given the status Zoop reports when we ask it directly. */
export function decideZoopTransition(eventType: string, verifiedZoopStatus: string | undefined): ZoopWebhookDecision {
  const rule = ZOOP_EVENT_RULES[eventType];
  if (!rule) return { action: 'ignore', reason: 'unmapped_event' };
  if (!verifiedZoopStatus || !rule.zoopStatuses.includes(verifiedZoopStatus)) {
    return { action: 'ignore', reason: 'status_mismatch' };
  }
  return { action: 'transition', target: rule.target };
}

/** Koin callback statuses → payment status. Same rule: the body is only a hint. */
export function decideKoinTransition(verifiedStatus: string | undefined): PaymentStatus | null {
  if (verifiedStatus === 'approved') return PaymentStatus.APPROVED_RISK;
  if (verifiedStatus === 'denied') return PaymentStatus.REFUSED;
  return null;
}
