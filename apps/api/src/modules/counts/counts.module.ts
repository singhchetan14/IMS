import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { InventoryModule } from '../inventory';
import { CountsController } from './counts.controller';
import { CountsService } from './counts.service';

@Module({
  imports: [CatalogModule, InventoryModule],
  controllers: [CountsController],
  providers: [CountsService],
  exports: [CountsService],
})
export class CountsModule {}
