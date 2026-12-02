import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientProxy } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { InboundController } from './inbound.controller';
import { InboundService } from './inbound.service';
import { ChannelIdentityType, ChannelType } from './dto/create-inbound-message.dto';
import { RedisService } from '../redis/redis.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { SanitizedInboundMessage } from './handlers/webhook-processing-context';

describe('InboundService', () => {
  it.each([
    {
      label: 'forwards the public tracking reply',
      reply: of({ status: 'tracking_found', assistantMessage: 'El reclamo REC-ABC123 se encuentra resuelto.' }),
      expected: 'El reclamo REC-ABC123 se encuentra resuelto.',
      dispatchResult: 'tracking_found',
    },
    {
      label: 'sends a fallback when ms-ai fails',
      reply: throwError(() => ({ status: 'error', message: 'Internal server error' })),
      expected: InboundService.AI_ERROR_FALLBACK_MESSAGE,
      dispatchResult: 'Internal server error',
    },
  ])('$label to the WhatsApp sender', async ({ reply, expected, dispatchResult }) => {
    const contactKey = 'whatsapp:phone:5493415551234';
    const multi = { set: jest.fn(), del: jest.fn(), exec: jest.fn().mockResolvedValue([]) };
    multi.set.mockReturnValue(multi);
    multi.del.mockReturnValue(multi);
    const redisClient = {
      lRange: jest.fn().mockResolvedValue([
        JSON.stringify({ messageText: 'ESTADO REC-ABC123', receivedAt: new Date().toISOString() }),
      ]),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      multi: jest.fn().mockReturnValue(multi),
    };
    const whatsappService = { sendTextMessage: jest.fn().mockResolvedValue('wamid.1') };
    const natsClient = {
      send: jest.fn().mockReturnValue(reply),
    };
    const service = new InboundService(
      { getClient: () => redisClient } as unknown as RedisService,
      { get: jest.fn() } as unknown as ConfigService,
      whatsappService as unknown as WhatsappService,
      natsClient as unknown as ClientProxy,
    );

    await (
      service as unknown as {
        consolidateAndDispatch: (key: string, payload: SanitizedInboundMessage) => Promise<void>;
      }
    ).consolidateAndDispatch(contactKey, {
      contactKey,
      channel: ChannelType.WHATSAPP,
      metadata: { phoneNumberId: '123' },
    } as unknown as SanitizedInboundMessage);

    expect(whatsappService.sendTextMessage).toHaveBeenCalledWith({
      phoneNumberId: '123',
      recipientPhone: '5493415551234',
      message: expected,
    });
    expect(redisClient.set).toHaveBeenCalledWith(
      expect.stringContaining('dispatch-result'),
      expect.stringContaining(dispatchResult),
      expect.anything(),
    );
    service.onModuleDestroy();
  });
});

describe('InboundController', () => {
  it('reserves WhatsApp sender identities for the Meta webhook', () => {
    const inboundService = { receiveMessage: jest.fn() };
    const controller = new InboundController(inboundService as unknown as InboundService);
    const payload = {
      channelIdentity: { type: ChannelIdentityType.PHONE, value: '5493415551234' },
      messageText: 'ESTADO REC-ABC123',
      responseWindow: { debounceMs: 2000, delayMs: 0 },
    };

    expect(() => controller.receiveMessage({ ...payload, channel: ChannelType.WHATSAPP }))
      .toThrow(ForbiddenException);
    expect(inboundService.receiveMessage).not.toHaveBeenCalled();

    const webPayload = { ...payload, channel: ChannelType.WEB };
    controller.receiveMessage(webPayload);
    expect(inboundService.receiveMessage).toHaveBeenCalledWith(webPayload);
  });
});
