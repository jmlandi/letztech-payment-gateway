import { Body, Controller, Headers, Logger, Post, Query, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PaymentsService } from '../payments/payments.service';
import { OutboxEvent } from '../outbox/entities/outbox.entity';
import { StoresService } from '../stores/stores.service';
import { RiskService } from '../risk/risk.service';
import { ProvidersService } from '../providers/providers.service';
import { constantTimeCompare } from '../common/utils/constant-time-compare';
import { decideKoinTransition, decideZoopTransition } from './zoop-webhook.verifier';

/**
 * Incoming provider webhooks. Neither Zoop nor Koin sign their callbacks, so
 * every body here is untrusted: it only tells us *which* payment to re-check.
 * The new status always comes from asking the provider directly.
 */
@Controller('webhooks')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);
  private readonly zoopToken: string | undefined;

  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly storesService: StoresService,
    private readonly riskService: RiskService,
    private readonly providersService: ProvidersService,
    config: ConfigService,
    @InjectRepository(OutboxEvent) private readonly outboxRepo: Repository<OutboxEvent>,
  ) {
    this.zoopToken = config.get<string>('ZOOP_WEBHOOK_TOKEN') || undefined;
    if (!this.zoopToken) {
      this.logger.warn('ZOOP_WEBHOOK_TOKEN is not set -- /webhooks/zoop relies on provider re-verification only');
    }
  }

  @Post('zoop')
  async handleZoop(
    @Body() body: Record<string, unknown>,
    @Query('token') token?: string,
    @Headers('authorization') authorization?: string,
  ): Promise<{ ok: boolean }> {
    // Zoop echoes the "authorization" value given at webhook registration as
    // the raw Authorization header (https://docs.zoop.co/docs/webhook-com-autorização);
    // ?token= is accepted as a fallback for webhooks registered via the dashboard.
    const presented = authorization?.replace(/^Bearer\s+/i, '') || token || '';
    if (this.zoopToken && !constantTimeCompare(presented, this.zoopToken)) {
      throw new UnauthorizedException({ error: { code: 'unauthorized', message: 'Invalid webhook token' } });
    }

    const eventType = body['type'] as string | undefined;
    const eventId = body['id'] as string | undefined;
    const payload = (body['payload'] ?? {}) as Record<string, unknown>;
    // receivable.* events carry the receivable as payload; the transaction id is nested.
    const transactionId = (payload['transaction'] ?? payload['id']) as string | undefined;
    const referenceId = payload['reference_id'] as string | undefined;

    this.logger.log({ eventId, eventType, transactionId }, 'Zoop webhook received');

    if (!eventId || !eventType || !referenceId || !transactionId) return { ok: true };

    const existing = await this.paymentsService.findByProviderEvent(eventId);
    if (existing) {
      this.logger.log({ eventId }, 'Zoop event already processed — skipping');
      return { ok: true };
    }

    const payment = await this.paymentsService.findForWebhook(referenceId);
    // The transaction must be one *we* created for this payment -- otherwise a
    // caller could pair our payment id with some other genuine Zoop transaction.
    if (!payment || !payment.providerCharges.some((c) => c.providerId === transactionId)) {
      this.logger.warn({ eventId, referenceId, transactionId }, 'Zoop webhook does not match any charge of ours — ignored');
      return { ok: true };
    }

    let verifiedStatus: string | undefined;
    try {
      const settings = await this.storesService.getSettings(payment.storeId);
      const charge = await this.providersService.getPaymentProvider(settings).getCharge(transactionId);
      verifiedStatus = (charge.raw as { status?: string } | undefined)?.status;
    } catch (err) {
      this.logger.error({ eventId, transactionId, err }, 'Could not verify Zoop webhook with Zoop — not applied');
      // Non-2xx so Zoop retries later.
      throw err;
    }

    const decision = decideZoopTransition(eventType, verifiedStatus);
    if (decision.action === 'ignore') {
      this.logger.warn({ eventId, eventType, verifiedStatus, reason: decision.reason }, 'Zoop webhook not applied');
      return { ok: true };
    }

    try {
      await this.paymentsService.transition(payment.id, payment.storeId, decision.target, 'zoop_webhook', body);
    } catch (err) {
      this.logger.warn({ eventId, err }, 'Zoop webhook state transition failed — check state or event order');
    }

    return { ok: true };
  }

  @Post('koin')
  async handleKoin(@Body() body: Record<string, unknown>): Promise<{ ok: boolean }> {
    const evaluationId = body['evaluation_id'] as string | undefined;
    const referenceId = body['reference_id'] as string | undefined;
    const status = body['status'] as string | undefined;

    this.logger.log({ evaluationId, referenceId, status }, 'Koin webhook received');

    if (!referenceId || !status) return { ok: true };

    const payment = await this.paymentsService.findForWebhook(referenceId);
    if (!payment) return { ok: true };

    // Ask Koin for the verdict instead of trusting the callback body.
    const settings = await this.storesService.getSettings(payment.storeId);
    const verdict = await this.riskService.checkStatus(settings, referenceId);
    const targetStatus = decideKoinTransition(verdict.status);
    if (!targetStatus) {
      this.logger.log({ evaluationId, claimed: status, verified: verdict.status }, 'Koin webhook: no final verdict yet');
      return { ok: true };
    }

    try {
      // Only reached for evaluations Koin resolved asynchronously (previously
      // "received"/under manual review) -- automatic approve/deny happens
      // synchronously in WakeService and never calls back here.
      await this.paymentsService.transition(payment.id, payment.storeId, targetStatus, 'koin_webhook', body);
      if (verdict.status === 'denied') {
        const settings = await this.storesService.getSettings(payment.storeId);
        await this.riskService.notify(settings, referenceId, { kind: 'not_collected' });
        await this.riskService.notify(settings, referenceId, { kind: 'cancelled', reason: 'requested_by_commerce' });
      }
    } catch (err) {
      this.logger.warn({ evaluationId, err }, 'Koin webhook state transition failed');
    }

    return { ok: true };
  }
}
