import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { InventoryModule } from '../inventory';
import { PurchasingModule } from '../purchasing';
import { ReplenishmentModule } from '../replenishment';
import { SalesModule } from '../sales';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [CatalogModule, InventoryModule, PurchasingModule, ReplenishmentModule, SalesModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
