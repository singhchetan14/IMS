import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { InventoryModule } from '../inventory';
import { CatalogImportController } from './catalog-import.controller';
import { CatalogImportService } from './catalog-import.service';

@Module({
  imports: [CatalogModule, InventoryModule],
  controllers: [CatalogImportController],
  providers: [CatalogImportService],
})
export class CatalogImportModule {}
