import { Injectable, NotFoundException } from '@nestjs/common';
import { LoanType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertCommissionRuleDto } from './dto/commission-rule.dto';

@Injectable()
export class CommissionRulesService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.commissionRule.findMany({ orderBy: { loanType: 'asc' } });
  }

  async upsert(loanType: LoanType, dto: UpsertCommissionRuleDto, actorId: string) {
    return this.prisma.commissionRule.upsert({
      where: { loanType },
      create: {
        loanType,
        ruleType: dto.ruleType,
        payoutPct: dto.payoutPct as any,
        flatAmount: dto.flatAmount as any,
        minAmount: dto.minAmount as any,
        maxAmount: dto.maxAmount as any,
        notes: dto.notes,
        active: dto.active ?? true,
        createdBy: actorId,
        updatedBy: actorId,
      },
      update: {
        ruleType: dto.ruleType,
        payoutPct: dto.payoutPct as any,
        flatAmount: dto.flatAmount as any,
        minAmount: dto.minAmount as any,
        maxAmount: dto.maxAmount as any,
        notes: dto.notes,
        active: dto.active,
        updatedBy: actorId,
      },
    });
  }

  async remove(loanType: LoanType) {
    const r = await this.prisma.commissionRule.findUnique({ where: { loanType } });
    if (!r) throw new NotFoundException();
    return this.prisma.commissionRule.update({
      where: { loanType },
      data: { active: false },
    });
  }
}
