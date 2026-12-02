import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { InboundService } from '../../inbound/inbound.service';
import { DispatchHandler } from './dispatch.handler';
import { SignatureValidationHandler } from './signature-validation.handler';
import { WebhookContext } from './webhook-context';

describe('DispatchHandler WhatsApp quick replies', () => {
  const inboundService = {
    receiveMessage: jest.fn().mockResolvedValue({ status: 'accepted' }),
  };
  const handler = new DispatchHandler(
    inboundService as unknown as InboundService,
    { get: jest.fn(() => undefined) } as unknown as ConfigService,
  );

  beforeEach(() => jest.clearAllMocks());

  const webhook = (buttonPayload: string) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'business-account',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: 'phone-number-id' },
              contacts: [{ wa_id: '5493415551234' }],
              messages: [
                {
                  id: 'wamid.button',
                  from: '5493415551234',
                  timestamp: '1791980000',
                  type: 'button',
                  button: { text: 'Confirmar', payload: buttonPayload },
                },
              ],
            },
          },
        ],
      },
    ],
  });

  it.each([
    ['smartservice|REC-ABC123|confirm', 'REC-ABC123 CONFORME'],
    ['smartservice|REC-ABC123|disagree', 'REC-ABC123 DISCONFORME'],
    ['smartservice|REC-ABC123|reopen', 'REC-ABC123 REABRIR'],
  ])(
    'maps %s into an AI command without requiring the citizen to retype the code',
    async (buttonPayload, messageText) => {
      const context = { stopped: false, extractedMessages: [] } as never;
      await handler.handle(webhook(buttonPayload) as never, context);

      expect(inboundService.receiveMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          channel: 'whatsapp',
          messageText,
          externalMessageId: 'wamid.button',
          channelIdentity: expect.objectContaining({
            normalizedValue: '5493415551234',
          }),
        }),
      );
    },
  );

  it('ignores invalid button payloads', async () => {
    const context = { stopped: false, extractedMessages: [] } as never;
    await handler.handle(webhook('untrusted-user-payload') as never, context);

    expect(inboundService.receiveMessage).not.toHaveBeenCalled();
  });

  it('only dispatches a Meta sender identity after verifying the webhook signature', async () => {
    const secret = 'test-secret';
    const validationHandler = new SignatureValidationHandler(
      new ConfigService({ META_WHATSAPP_APP_SECRET: secret }),
    );
    validationHandler.setNext(handler);
    const message = webhook('smartservice|REC-ABC123|confirm');
    const rawBody = Buffer.from(JSON.stringify(message));
    const context: WebhookContext = { rawBody, stopped: false, extractedMessages: [] };

    await expect(validationHandler.handle(message, context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(inboundService.receiveMessage).not.toHaveBeenCalled();

    context.signatureHeader = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
    await validationHandler.handle(message, context);

    expect(inboundService.receiveMessage).toHaveBeenCalledTimes(1);
    expect(inboundService.receiveMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'whatsapp',
        channelIdentity: expect.objectContaining({ normalizedValue: '5493415551234' }),
      }),
    );
  });

  it('does not dispatch if Meta signature validation is not configured', async () => {
    const validationHandler = new SignatureValidationHandler(
      new ConfigService({}, { skipProcessEnv: true }),
    );
    validationHandler.setNext(handler);

    await expect(
      validationHandler.handle(webhook('smartservice|REC-ABC123|confirm'), {
        stopped: false,
        extractedMessages: [],
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(inboundService.receiveMessage).not.toHaveBeenCalled();
  });
});