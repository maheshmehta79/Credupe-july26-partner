import { Injectable, NotFoundException } from '@nestjs/common';
import { ApplicationStatus, CommissionStatus, LeadStatus, LoanType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type LeaderboardMetric = 'disbursed' | 'leads' | 'commission';

@Injectable()
export class PartnerDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── /partners/me — extended (existing list returns the bare model) ───────
  async getMine(userId: string) {
    const p = await this.prisma.partnerProfile.findUnique({
      where: { userId },
      include: { user: { select: { id: true, email: true, mobile: true, isActive: true, lastLoginAt: true } } },
    });
    if (!p) throw new NotFoundException('Partner profile not found');
    return p;
  }

  // ─── Dashboard home: KPI tiles + funnel ──────────────────────────────────
  async home(userId: string) {
    const partner = await this.prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw new NotFoundException('Partner profile not found');

    const [
      totalLeads,
      leadsByStatus,
      commissionAgg,
      paidAgg,
      pendingAgg,
      rankRow,
      activeCount,
    ] = await Promise.all([
      this.prisma.lead.count({ where: { partnerId: partner.id, deletedAt: null } }),
      this.prisma.lead.groupBy({
        by: ['status'],
        where: { partnerId: partner.id, deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.commission.aggregate({
        where: { partnerId: partner.id },
        _sum: { amount: true },
      }),
      this.prisma.commission.aggregate({
        where: { partnerId: partner.id, status: CommissionStatus.PAID },
        _sum: { amount: true },
      }),
      this.prisma.commission.aggregate({
        where: {
          partnerId: partner.id,
          status: { in: [CommissionStatus.PENDING, CommissionStatus.APPROVED] },
        },
        _sum: { amount: true },
      }),
      this.prisma.commission.groupBy({
        by: ['partnerId'],
        _sum: { amount: true },
        orderBy: { _sum: { amount: 'desc' } },
      }),
      this.prisma.partnerProfile.count({ where: { deletedAt: null } }),
    ]);

    const sortedRanks = rankRow.map((r) => r.partnerId);
    const myRank = sortedRanks.indexOf(partner.id);

    const conversions = (leadsByStatus.find((r) => r.status === LeadStatus.CONVERTED)?._count?._all) || 0;
    const conversionRate = totalLeads ? Number(((conversions / totalLeads) * 100).toFixed(1)) : 0;

    return {
      partner: {
        id: partner.id,
        partnerCode: partner.partnerCode,
        businessName: partner.businessName,
        tier: partner.tier,
        kycStatus: partner.kycStatus,
        onboardingStep: partner.onboardingStep,
        activatedAt: partner.activatedAt,
        joinedAt: partner.createdAt,
      },
      kpis: {
        totalLeads,
        conversions,
        conversionRate,
        totalCommissionEarned: Number(commissionAgg._sum.amount || 0),
        commissionPaid: Number(paidAgg._sum.amount || 0),
        commissionPending: Number(pendingAgg._sum.amount || 0),
        rank: myRank >= 0 ? myRank + 1 : null,
        totalPartners: activeCount,
      },
      leadsByStatus: Object.fromEntries(leadsByStatus.map((r) => [r.status, r._count._all])),
    };
  }

  // ─── Earnings / commission breakdown ─────────────────────────────────────
  async earnings(userId: string) {
    const partner = await this.prisma.partnerProfile.findUnique({ where: { userId } });
    if (!partner) throw new NotFoundException('Partner profile not found');

    const [byStatus, byMonth, recentItems, rules] = await Promise.all([
      this.prisma.commission.groupBy({
        by: ['status'],
        where: { partnerId: partner.id },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      // Monthly trend (last 6 months) via raw SQL for portability
      this.prisma.$queryRaw<{ month: Date; total: number }[]>`
        SELECT date_trunc('month', "createdAt") AS month, COALESCE(SUM(amount), 0)::float AS total
        FROM "Commission"
        WHERE "partnerId" = ${partner.id}
        GROUP BY 1
        ORDER BY 1 DESC
        LIMIT 6
      `,
      this.prisma.commission.findMany({
        where: { partnerId: partner.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          lead: { select: { id: true, customerName: true, loanType: true, amountRequested: true } },
        },
      }),
      this.prisma.commissionRule.findMany({ where: { active: true }, orderBy: { loanType: 'asc' } }),
    ]);

    const fmtBucket = (s: CommissionStatus) =>
      byStatus.find((b) => b.status === s) || { _sum: { amount: 0 }, _count: { _all: 0 } };

    return {
      summary: {
        total: Number((byStatus.reduce((a, b) => a + Number(b._sum.amount || 0), 0)).toFixed(2)),
        paid: Number(fmtBucket(CommissionStatus.PAID)._sum.amount || 0),
        approved: Number(fmtBucket(CommissionStatus.APPROVED)._sum.amount || 0),
        pending: Number(fmtBucket(CommissionStatus.PENDING)._sum.amount || 0),
        reversed: Number(fmtBucket(CommissionStatus.REVERSED)._sum.amount || 0),
      },
      monthly: byMonth.map((b) => ({ month: b.month, total: Number(b.total) })).reverse(),
      recent: recentItems.map((c) => ({
        id: c.id,
        amount: Number(c.amount),
        payoutPct: c.payoutPct ? Number(c.payoutPct) : null,
        status: c.status,
        paidAt: c.paidAt,
        createdAt: c.createdAt,
        lead: c.lead
          ? {
              id: c.lead.id,
              customerName: c.lead.customerName,
              loanType: c.lead.loanType,
              amountRequested: c.lead.amountRequested ? Number(c.lead.amountRequested) : null,
            }
          : null,
      })),
      // Surface the rate card so partner sees transparent commission %
      rateCard: rules.map((r) => ({
        loanType: r.loanType,
        ruleType: r.ruleType,
        payoutPct: r.payoutPct ? Number(r.payoutPct) : null,
        flatAmount: r.flatAmount ? Number(r.flatAmount) : null,
        notes: r.notes,
      })),
    };
  }

  // ─── Leaderboard ─────────────────────────────────────────────────────────
  async leaderboard(metric: LeaderboardMetric, userId: string, limit = 25) {
    const me = await this.prisma.partnerProfile.findUnique({ where: { userId } });

    let rows: { partnerId: string; value: number }[] = [];

    if (metric === 'commission') {
      const grp = await this.prisma.commission.groupBy({
        by: ['partnerId'],
        _sum: { amount: true },
        orderBy: { _sum: { amount: 'desc' } },
      });
      rows = grp.map((g) => ({ partnerId: g.partnerId, value: Number(g._sum.amount || 0) }));
    } else if (metric === 'leads') {
      const grp = await this.prisma.lead.groupBy({
        by: ['partnerId'],
        where: { deletedAt: null, status: { in: [LeadStatus.CONVERTED, LeadStatus.APPLICATION_CREATED] } },
        _count: { _all: true },
        orderBy: { _count: { partnerId: 'desc' } },
      });
      rows = grp.map((g) => ({ partnerId: g.partnerId, value: g._count._all }));
    } else {
      // disbursed — sum of approvedAmount for DISBURSED applications, grouped by partner via lead linkage
      const raw = await this.prisma.$queryRaw<{ partnerId: string; total: number }[]>`
        SELECT l."partnerId" AS "partnerId",
               COALESCE(SUM(a."approvedAmount"), 0)::float AS total
        FROM "Lead" l
        JOIN "LoanApplication" a ON a.id = l."applicationId"
        WHERE a.status = 'DISBURSED'
        GROUP BY l."partnerId"
        ORDER BY total DESC
      `;
      rows = raw.map((r) => ({ partnerId: r.partnerId, value: Number(r.total) }));
    }

    // Hydrate with partner business names; ensure all known partners appear (even with 0)
    const allPartners = await this.prisma.partnerProfile.findMany({
      where: { deletedAt: null },
      select: { id: true, partnerCode: true, businessName: true, city: true, tier: true },
    });
    const partnerMap = Object.fromEntries(allPartners.map((p) => [p.id, p]));
    const knownIds = new Set(rows.map((r) => r.partnerId));
    for (const p of allPartners) {
      if (!knownIds.has(p.id)) rows.push({ partnerId: p.id, value: 0 });
    }
    rows.sort((a, b) => b.value - a.value);

    const ranked = rows.map((r, i) => ({
      rank: i + 1,
      partnerId: r.partnerId,
      partnerCode: partnerMap[r.partnerId]?.partnerCode ?? null,
      businessName: partnerMap[r.partnerId]?.businessName ?? '(unknown)',
      city: partnerMap[r.partnerId]?.city ?? null,
      tier: partnerMap[r.partnerId]?.tier ?? null,
      value: r.value,
      isMe: me ? r.partnerId === me.id : false,
    }));

    const myEntry = me ? ranked.find((r) => r.partnerId === me.id) ?? null : null;
    return {
      metric,
      total: ranked.length,
      top: ranked.slice(0, limit),
      me: myEntry,
    };
  }

  // ─── Documents for the partner (KYC etc.) ────────────────────────────────
  async documents(userId: string) {
    const docs = await this.prisma.document.findMany({
      where: { ownerUserId: userId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return docs;
  }
}
