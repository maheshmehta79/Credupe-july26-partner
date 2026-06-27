import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { PartnerDashboardService, LeaderboardMetric } from './partner-dashboard.service';

@ApiTags('Partner Dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('partner-dashboard')
export class PartnerDashboardController {
  constructor(private readonly svc: PartnerDashboardService) {}

  @Roles(Role.PARTNER) @Get('home')
  home(@CurrentUser() u: AuthUser) {
    return this.svc.home(u.sub);
  }

  @Roles(Role.PARTNER) @Get('earnings')
  earnings(@CurrentUser() u: AuthUser) {
    return this.svc.earnings(u.sub);
  }

  @Roles(Role.PARTNER) @Get('documents')
  documents(@CurrentUser() u: AuthUser) {
    return this.svc.documents(u.sub);
  }

  @ApiQuery({ name: 'metric', required: false, enum: ['disbursed', 'leads', 'commission'] })
  @ApiQuery({ name: 'limit', required: false })
  @Roles(Role.PARTNER, Role.ADMIN) @Get('leaderboard')
  leaderboard(
    @CurrentUser() u: AuthUser,
    @Query('metric') metric: LeaderboardMetric = 'disbursed',
    @Query('limit') limit?: string,
  ) {
    const allowed: LeaderboardMetric[] = ['disbursed', 'leads', 'commission'];
    const m = allowed.includes(metric) ? metric : 'disbursed';
    return this.svc.leaderboard(m, u.sub, limit ? Math.min(Number(limit), 100) : 25);
  }
}
