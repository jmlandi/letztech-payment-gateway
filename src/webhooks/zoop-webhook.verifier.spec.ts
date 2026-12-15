import { PaymentStatus } from '../domain/state-machine/allowed-transitions';
import { decideKoinTransition, decideZoopTransition } from './zoop-webhook.verifier';

describe('decideZoopTransition', () => {
  it('applies an event Zoop confirms', () => {
    expect(decideZoopTransition('transaction.succeeded', 'succeeded')).toEqual({
      action: 'transition',
      target: PaymentStatus.CAPTURED,
    });
  });

  it('refuses a forged "paid" event for a transaction Zoop still reports as pending', () => {
    expect(decideZoopTransition('transaction.paid', 'pending')).toEqual({ action: 'ignore', reason: 'status_mismatch' });
  });

  it('refuses when Zoop returned no status', () => {
    expect(decideZoopTransition('transaction.refunded', undefined)).toEqual({ action: 'ignore', reason: 'status_mismatch' });
  });

  it('ignores event types it does not know', () => {
    expect(decideZoopTransition('seller.updated', 'active')).toEqual({ action: 'ignore', reason: 'unmapped_event' });
  });

  it.each([
    ['transaction.authorized', 'pre_authorized', PaymentStatus.AUTHORIZED],
    ['transaction.failed', 'failed', PaymentStatus.REFUSED],
    ['transaction.reversed', 'canceled', PaymentStatus.CANCELLED],
    ['transaction.charged_back', 'charged_back', PaymentStatus.CHARGEBACK],
    ['transaction.refunded', 'refunded', PaymentStatus.REFUNDED],
    ['transaction.expired', 'canceled', PaymentStatus.EXPIRED],
    ['receivable.paid', 'succeeded', PaymentStatus.SETTLED],
  ])('%s + Zoop status %s → %s', (event, zoopStatus, target) => {
    expect(decideZoopTransition(event, zoopStatus)).toEqual({ action: 'transition', target });
  });
});

describe('decideKoinTransition', () => {
  it('maps verified verdicts only', () => {
    expect(decideKoinTransition('approved')).toBe(PaymentStatus.APPROVED_RISK);
    expect(decideKoinTransition('denied')).toBe(PaymentStatus.REFUSED);
    expect(decideKoinTransition('received')).toBeNull();
    expect(decideKoinTransition(undefined)).toBeNull();
  });
});
