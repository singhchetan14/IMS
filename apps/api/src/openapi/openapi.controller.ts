import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../common/auth-context';
import { buildOpenApiDocument } from './document';

@Controller('v1')
export class OpenApiController {
  private readonly document = buildOpenApiDocument();

  @Public()
  @Get('openapi.json')
  @Header('Cache-Control', 'public, max-age=300')
  openapi() {
    return this.document;
  }
}
