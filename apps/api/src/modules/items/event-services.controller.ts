import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { MAX_REFERENCE_IMAGE_BYTES } from '../quotations/quotation-reference-images';
import { EventServicesService } from './event-services.service';

@Controller('event-services')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EventServicesController {
  constructor(private readonly eventServicesService: EventServicesService) {}

  @Get()
  list(@Query('includeInactive') includeInactive?: string) {
    return this.eventServicesService.listCatalog(includeInactive === 'true');
  }

  @Post()
  @Roles(Role.ADMIN)
  create(@Body() body: any, @Req() req: any) {
    return this.eventServicesService.create(body, req.user?.sub ?? req.user?.userId);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  update(@Param('id') id: string, @Body() body: any) {
    return this.eventServicesService.update(id, body);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  remove(@Param('id') id: string) {
    return this.eventServicesService.remove(id);
  }

  @Post(':id/reference-image')
  @Roles(Role.ADMIN)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_REFERENCE_IMAGE_BYTES, files: 1 },
    }),
  )
  attachReferenceImage(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: any,
  ) {
    return this.eventServicesService.attachReferenceImage(id, file, req.user?.sub ?? req.user?.userId);
  }

  @Get(':id/reference-image/content')
  async readReferenceImageContent(@Param('id') id: string, @Res() res: Response) {
    const file = await this.eventServicesService.readReferenceImageContent(id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    return res.send(file.buffer);
  }
}
