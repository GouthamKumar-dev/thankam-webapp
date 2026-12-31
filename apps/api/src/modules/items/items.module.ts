import { Module } from '@nestjs/common';
import { EventServicesController } from './event-services.controller';
import { EventServicesService } from './event-services.service';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';

@Module({
  controllers: [ItemsController, EventServicesController],
  providers: [ItemsService, EventServicesService],
  exports: [ItemsService, EventServicesService],
})
export class ItemsModule {}
