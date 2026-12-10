import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity';
import { InventoryModule } from '../inventory';
import { OnboardingController } from './onboarding.controller';

@Module({ imports: [IdentityModule, InventoryModule], controllers: [OnboardingController] })
export class OnboardingModule {}
