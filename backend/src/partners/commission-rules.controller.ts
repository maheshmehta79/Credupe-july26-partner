import { Body, Controller, Delete, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LoanType, Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CommissionRulesService } from './commission-rules.service';
import { UpsertCommissionRuleDto } from './dto/commission-rule.dto';

@ApiTags('Commission Rules')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('commission-rules')
export class CommissionRulesController {
  constructor(private readonly svc: CommissionRulesService) {}

  // Public to authenticated users so partners can see the rate card.
  @Roles(Role.PARTNER, Role.ADMIN, Role.EMPLOYEE) @Get()
  list() { return this.svc.list(); }

  @Roles(Role.ADMIN) @Put(':loanType')
  upsert(
    @Param('loanType') loanType: LoanType,
    @Body() dto: UpsertCommissionRuleDto,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.upsert(loanType, dto, u.sub);
  }

  @Roles(Role.ADMIN) @Delete(':loanType')
  deactivate(@Param('loanType') loanType: LoanType) {
    return this.svc.remove(loanType);
  }
}
