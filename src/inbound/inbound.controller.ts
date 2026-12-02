import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  ChannelType,
  CreateInboundMessageDto,
} from './dto/create-inbound-message.dto';
import { InboundService } from './inbound.service';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';

@ApiTags('Inbound')
@Controller('inbound')
export class InboundController {
  constructor(private readonly inboundService: InboundService) {}

  // POST /api/inbound/messages
  // WhatsApp tiene su propio webhook con validación de firma.
  // Responde con 202 Accepted: el mensaje fue recibido y encolado, pero aún no procesado por IA.
  @Public()
  @Post('messages')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Recibe mensajes inbound de canales distintos de WhatsApp',
  })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    description: 'Mensaje aceptado y validado por gateway',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'WhatsApp solo se acepta mediante el webhook firmado de Meta',
  })
  receiveMessage(@Body() payload: CreateInboundMessageDto) {
    if (payload.channel === ChannelType.WHATSAPP) {
      throw new ForbiddenException(
        'Los mensajes de WhatsApp solo se aceptan mediante el webhook firmado de Meta',
      );
    }

    return this.inboundService.receiveMessage(payload);
  }

  // GET /api/inbound/messages/context?contactKey=whatsapp:phone:5491166660000
  // Endpoint de diagnóstico: devuelve el estado actual del contacto en Redis
  // (contexto, buffer de mensajes, último dispatch a ms-ai y último mensaje saliente).
  @Roles('ADMIN')
  @Get('messages/context')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Consulta contexto, buffer de mensajes y lote pendiente de envío a ms-ai por contactKey',
  })
  @ApiQuery({
    name: 'contactKey',
    required: true,
    example: 'whatsapp:phone:5491166660000',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Contexto, mensajes en buffer y payload listo para ms-ai',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'No existe contexto para el contactKey indicado',
  })
  async getContext(@Query('contactKey') contactKey: string) {
    const result = await this.inboundService.getContext(contactKey?.trim());

    if (!result) {
      throw new NotFoundException(
        `No se encontró contexto para contactKey: ${contactKey}`,
      );
    }

    return result;
  }
}
