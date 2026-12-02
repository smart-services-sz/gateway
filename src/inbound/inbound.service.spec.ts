import { ConfigService } from '@nestjs/config';
import { ClientProxy } from '@nestjs/microservices';
import { throwError } from 'rxjs';
import { InboundService } from './inbound.service';
import { ChannelType } from './dto/create-inbound-message.dto';
import { RedisService } from '../redis/redis.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { SanitizedInboundMessage } from './handlers/webhook-processing-context';

describe('InboundService', () => {
  it('replies to the citizen with a fallback message when ms-ai fails', async () => {
    const contactKey = 'whatsapp:phone:5493415551234';
    const multi = { set: jest.fn(), del: jest.fn(), exec: jest.fn().mockResolvedValue([]) };
    multi.set.mockReturnValue(multi);
    multi.del.mockReturnValue(multi);
    const redisClient = {
      lRange: jest.fn().mockResolvedValue([
        JSON.stringify({ messageText: 'zanja tapada', receivedAt: new Date().toISOString() }),
      ]),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      multi: jest.fn().mockReturnValue(multi),
    };
    const whatsappService = { sendTextMessage: jest.fn().mockResolvedValue('wamid.1') };
    const natsClient = {
      // Forma en que NATS entrega una excepcion no-RPC lanzada en ms-ai.
      send: jest.fn(() => throwError(() => ({ status: 'error', message: 'Internal server error' }))),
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
      message: InboundService.AI_ERROR_FALLBACK_MESSAGE,
    });
    expect(redisClient.set).toHaveBeenCalledWith(
      expect.stringContaining('dispatch-result'),
      expect.stringContaining('Internal server error'),
      expect.anything(),
    );
    service.onModuleDestroy();
  });
});
