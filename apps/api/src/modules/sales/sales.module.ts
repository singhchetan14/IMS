import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { IdentityModule } from '../identity';
import { InventoryModule } from '../inventory';
import { CustomersService } from './customers.service';
import { CustomersController, SalesController } from './sales.controller';
import { SalesService } from './sales.service';

@Module({
  imports: [CatalogModule, IdentityModule, InventoryModule],
  controllers: [SalesController, CustomersController],
  providers: [SalesService, CustomersService],
  exports: [SalesService, CustomersService],
})
export class SalesModule {}
