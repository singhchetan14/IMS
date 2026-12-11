// Aggregates every module's tables for Drizzle Kit and the typed client.
// Application code must import a module's tables only inside that module.
export * from '../modules/audit/audit.schema';
export * from '../modules/catalog/catalog.schema';
export * from '../modules/identity/identity.schema';
export * from '../modules/inventory/inventory.schema';
export * from '../modules/platform/platform.schema';
export * from '../modules/purchasing/purchasing.schema';
export * from '../modules/sales/sales.schema';
export * from '../modules/replenishment/replenishment.schema';
export * from '../modules/counts/counts.schema';
export * from '../modules/transfers/transfers.schema';
