import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PartnersService } from './partners.service';
import { PartnersController } from './partners.controller';
import { PartnerOnboardingService } from './partner-onboarding.service';
import { PartnerOnboardingController } from './partner-onboarding.controller';
import { PartnerDashboardService } from './partner-dashboard.service';
import { PartnerDashboardController } from './partner-dashboard.controller';
import { CommissionRulesService } from './commission-rules.service';
import { CommissionRulesController } from './commission-rules.controller';

@Module({
  imports: [
    // Reuse access secret for onboarding session signing
    JwtModule.register({}),
  ],
  controllers: [
    PartnersController,
    PartnerOnboardingController,
    PartnerDashboardController,
    CommissionRulesController,
  ],
  providers: [
    PartnersService,
    PartnerOnboardingService,
    PartnerDashboardService,
    CommissionRulesService,
  ],
  exports: [PartnersService],
})
export class PartnersModule {}
