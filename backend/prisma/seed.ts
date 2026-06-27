/* eslint-disable no-console */
import 'dotenv/config';
import { LoanType, NotificationChannel, PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@credupe.local';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin@12345';
  const salt = Number(process.env.BCRYPT_SALT_ROUNDS || 10);
  const passwordHash = await bcrypt.hash(adminPassword, salt);

  // ── Admin
  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    create: { email: adminEmail, passwordHash, role: Role.ADMIN },
    update: { passwordHash, role: Role.ADMIN, isActive: true },
  });
  console.log('→ admin:', admin.email);

  // ── Demo customer
  const customer = await prisma.user.upsert({
    where: { email: 'customer@credupe.local' },
    create: {
      email: 'customer@credupe.local',
      passwordHash: await bcrypt.hash('Customer@123', salt),
      role: Role.CUSTOMER,
      mobile: '+919999900001',
      customerProfile: {
        create: {
          firstName: 'Rohan', lastName: 'Sharma', city: 'Mumbai', state: 'MH',
          pincode: '400001', monthlyIncome: 120000 as any, cibilRange: '750-800',
          employmentType: 'SALARIED',
        },
      },
    },
    update: {},
  });

  // ── Demo partner
  const partner = await prisma.user.upsert({
    where: { email: 'partner@credupe.local' },
    create: {
      email: 'partner@credupe.local',
      passwordHash: await bcrypt.hash('Partner@123', salt),
      role: Role.PARTNER,
      mobile: '+919999900002',
      partnerProfile: {
        create: {
          partnerCode: 'CRD-PA00001',
          businessName: 'Acme Financial Services',
          contactPerson: 'Neha Verma',
          email: 'partner@credupe.local',
          mobile: '+919999900002',
          city: 'Bangalore', state: 'KA', pincode: '560001',
          address: '4th Floor, Tech Park, Whitefield',
          gstNumber: '29AABCA1234C1ZN',
          panNumber: 'AABCA1234C',
          panLast4: '234C',
          bankAccount: {
            bankName: 'HDFC Bank',
            accountHolder: 'Acme Financial Services LLP',
            accountNumber: '50100123456789',
            ifsc: 'HDFC0000123',
          },
          kycStatus: 'VERIFIED',
          onboardingStep: 'COMPLETE',
          tier: 'GOLD',
          mobileVerifiedAt: new Date(),
          emailVerifiedAt: new Date(),
          agreementSignedAt: new Date(),
          activatedAt: new Date(),
        },
      },
    },
    update: {
      partnerProfile: {
        update: {
          gstNumber: '29AABCA1234C1ZN',
          panNumber: 'AABCA1234C',
          panLast4: '234C',
          pincode: '560001',
          address: '4th Floor, Tech Park, Whitefield',
          bankAccount: {
            bankName: 'HDFC Bank',
            accountHolder: 'Acme Financial Services LLP',
            accountNumber: '50100123456789',
            ifsc: 'HDFC0000123',
          },
        },
      },
    },
  });

  // ── Demo employee (internal loan officer)
  const employee = await prisma.user.upsert({
    where: { email: 'employee@credupe.local' },
    create: {
      email: 'employee@credupe.local',
      passwordHash: await bcrypt.hash('Employee@123', salt),
      role: Role.EMPLOYEE,
      mobile: '+919999900003',
      employeeProfile: {
        create: {
          employeeCode: 'CRP-EMP-0001',
          fullName: 'Krish Mehra',
          designation: 'Senior Loan Officer',
          department: 'Retail Loans',
          branch: 'Mumbai — Andheri East',
          city: 'Mumbai',
          monthlyTarget: 50_000_000 as any,   // ₹5 Cr disbursal target
          joinedAt: new Date('2024-03-15'),
        },
      },
    },
    update: {},
  });
  console.log('→ employee:', employee.email);

  // ── Lenders
  const lenderSeeds = [
    { name: 'HDFC Bank',  slug: 'hdfc-bank' },
    { name: 'ICICI Bank', slug: 'icici-bank' },
    { name: 'Axis Bank',  slug: 'axis-bank' },
    { name: 'SBI',        slug: 'sbi' },
    { name: 'Bajaj Finserv', slug: 'bajaj-finserv' },
  ];
  const lenders = [];
  for (const l of lenderSeeds) {
    lenders.push(await prisma.lender.upsert({
      where: { slug: l.slug },
      create: { name: l.name, slug: l.slug, active: true, integrationMode: 'mock' },
      update: {},
    }));
  }

  // ── Loan products (one PL + one HL per lender, varied rates)
  const productSeeds: any[] = [];
  lenders.forEach((lender, idx) => {
    productSeeds.push({
      slug: `${lender.slug}-personal-loan`,
      name: `${lender.name} Personal Loan`,
      lenderId: lender.id,
      loanType: LoanType.PERSONAL_LOAN,
      minAmount: 50000, maxAmount: 4000000,
      minTenureMonths: 12, maxTenureMonths: 60,
      minInterestRate: 10.49 + idx * 0.25, maxInterestRate: 18 + idx * 0.25,
      processingFeePct: 1.5, commissionPct: 1.0,
      minMonthlyIncome: 25000, minCibilScore: 700, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-home-loan`,
      name: `${lender.name} Home Loan`,
      lenderId: lender.id,
      loanType: LoanType.HOME_LOAN,
      minAmount: 500000, maxAmount: 50000000,
      minTenureMonths: 60, maxTenureMonths: 360,
      minInterestRate: 8.4 + idx * 0.1, maxInterestRate: 11 + idx * 0.1,
      processingFeePct: 0.5, commissionPct: 0.5,
      minMonthlyIncome: 40000, minCibilScore: 720, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-car-loan`,
      name: `${lender.name} Car Loan`,
      lenderId: lender.id,
      loanType: LoanType.CAR_LOAN,
      minAmount: 100000, maxAmount: 5000000,
      minTenureMonths: 12, maxTenureMonths: 84,
      minInterestRate: 8.75 + idx * 0.10, maxInterestRate: 12 + idx * 0.10,
      processingFeePct: idx === 2 ? 0.25 : 0.5, commissionPct: 0.7,
      minMonthlyIncome: 30000, minCibilScore: 700, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-used-car-loan`,
      name: `${lender.name} Used Car Loan`,
      lenderId: lender.id,
      loanType: LoanType.USED_CAR_LOAN,
      minAmount: 100000, maxAmount: 3000000,
      minTenureMonths: 12, maxTenureMonths: 60,
      minInterestRate: 11.5 + idx * 0.15, maxInterestRate: 16 + idx * 0.15,
      processingFeePct: 0.75, commissionPct: 0.9,
      minMonthlyIncome: 25000, minCibilScore: 680, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-two-wheeler-loan`,
      name: `${lender.name} Two-Wheeler Loan`,
      lenderId: lender.id,
      loanType: LoanType.TWO_WHEELER_LOAN,
      minAmount: 30000, maxAmount: 500000,
      minTenureMonths: 12, maxTenureMonths: 48,
      minInterestRate: 10.99 + idx * 0.20, maxInterestRate: 18 + idx * 0.20,
      processingFeePct: 1.0, commissionPct: 1.2,
      minMonthlyIncome: 15000, minCibilScore: 650, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-loan-against-property`,
      name: `${lender.name} Loan Against Property`,
      lenderId: lender.id,
      loanType: LoanType.LOAN_AGAINST_PROPERTY,
      minAmount: 500000, maxAmount: 50000000,
      minTenureMonths: 60, maxTenureMonths: 240,
      minInterestRate: 9.5 + idx * 0.15, maxInterestRate: 13 + idx * 0.15,
      processingFeePct: 1.0, commissionPct: 0.8,
      minMonthlyIncome: 50000, minCibilScore: 700, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-business-loan`,
      name: `${lender.name} Business Loan`,
      lenderId: lender.id,
      loanType: LoanType.BUSINESS_LOAN,
      minAmount: 100000, maxAmount: 50000000,
      minTenureMonths: 12, maxTenureMonths: 84,
      minInterestRate: 12 + idx * 0.25, maxInterestRate: 21 + idx * 0.25,
      processingFeePct: 1.5, commissionPct: 1.5,
      minMonthlyIncome: 80000, minCibilScore: 700, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-education-loan`,
      name: `${lender.name} Education Loan`,
      lenderId: lender.id,
      loanType: LoanType.EDUCATION_LOAN,
      minAmount: 100000, maxAmount: 15000000,
      minTenureMonths: 60, maxTenureMonths: 180,
      minInterestRate: 8.85 + idx * 0.15, maxInterestRate: 14 + idx * 0.15,
      processingFeePct: idx === 3 ? 0 : 0.5, commissionPct: 0.6,
      minMonthlyIncome: 20000, minCibilScore: 680, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-gold-loan`,
      name: `${lender.name} Gold Loan`,
      lenderId: lender.id,
      loanType: LoanType.GOLD_LOAN,
      minAmount: 25000, maxAmount: 5000000,
      minTenureMonths: 3, maxTenureMonths: 36,
      minInterestRate: 8.5 + idx * 0.20, maxInterestRate: 16 + idx * 0.20,
      processingFeePct: 0.5, commissionPct: 0.5,
      minMonthlyIncome: 15000, minCibilScore: 600, active: true,
    });
    productSeeds.push({
      slug: `${lender.slug}-micro-loan`,
      name: `${lender.name} Micro Loan`,
      lenderId: lender.id,
      loanType: LoanType.MICRO_LOAN,
      minAmount: 10000, maxAmount: 500000,
      minTenureMonths: 6, maxTenureMonths: 36,
      minInterestRate: 14 + idx * 0.30, maxInterestRate: 24 + idx * 0.30,
      processingFeePct: 2.0, commissionPct: 2.0,
      minMonthlyIncome: 10000, minCibilScore: 600, active: true,
    });
  });
  for (const p of productSeeds) {
    await prisma.loanProduct.upsert({
      where: { slug: p.slug },
      create: p,
      update: {},
    });
  }

  // ── Notification templates
  const templates = [
    { code: 'APPLICATION_STATUS_CHANGED', channel: NotificationChannel.IN_APP, subject: 'Application update', body: 'Your application {{referenceNo}} is now {{status}}.' },
    { code: 'OTP_LOGIN', channel: NotificationChannel.SMS, subject: null, body: 'Your Credupe OTP is {{code}}. Valid 5 min.' },
    { code: 'LEAD_CREATED', channel: NotificationChannel.EMAIL, subject: 'New lead received', body: 'A new lead {{customerName}} has been created.' },
  ];
  for (const t of templates) {
    await prisma.notificationTemplate.upsert({
      where: { code: t.code },
      create: t as any,
      update: t as any,
    });
  }

  // ── Commission rules (one per LoanType — admin can edit later)
  const commissionRules: any[] = [
    { loanType: LoanType.PERSONAL_LOAN,         ruleType: 'PERCENT', payoutPct: 1.20 },
    { loanType: LoanType.HOME_LOAN,             ruleType: 'PERCENT', payoutPct: 0.50 },
    { loanType: LoanType.LOAN_AGAINST_PROPERTY, ruleType: 'PERCENT', payoutPct: 0.80 },
    { loanType: LoanType.BUSINESS_LOAN,         ruleType: 'PERCENT', payoutPct: 1.50 },
    { loanType: LoanType.CAR_LOAN,              ruleType: 'PERCENT', payoutPct: 0.70 },
    { loanType: LoanType.USED_CAR_LOAN,         ruleType: 'PERCENT', payoutPct: 0.90 },
    { loanType: LoanType.TWO_WHEELER_LOAN,      ruleType: 'PERCENT', payoutPct: 1.20 },
    { loanType: LoanType.EDUCATION_LOAN,        ruleType: 'PERCENT', payoutPct: 0.60 },
    { loanType: LoanType.GOLD_LOAN,             ruleType: 'PERCENT', payoutPct: 0.50 },
    { loanType: LoanType.MICRO_LOAN,            ruleType: 'PERCENT', payoutPct: 2.00 },
    { loanType: LoanType.CREDIT_CARD,           ruleType: 'FLAT',    flatAmount: 1500 },
  ];
  for (const r of commissionRules) {
    await prisma.commissionRule.upsert({
      where: { loanType: r.loanType },
      create: r,
      update: {},
    });
  }
  console.log(`→ commission rules: ${commissionRules.length}`);

  // ── Demo leads + commissions for the partner (so dashboard isn't empty) ──
  const partnerProfile = await prisma.partnerProfile.findUnique({ where: { userId: partner.id } });
  const productCatalog = await prisma.loanProduct.findMany({ take: 6 });
  if (partnerProfile && productCatalog.length) {
    const demoLeads = [
      { customerName: 'Suresh P.',  customerMobile: '+919812340001', loanType: LoanType.HOME_LOAN,      amountRequested: 4500000, status: 'CONVERTED'           as const, commissionAmt: 22500, commissionStatus: 'PAID'     as const },
      { customerName: 'Meena K.',   customerMobile: '+919812340002', loanType: LoanType.PERSONAL_LOAN,  amountRequested:  600000, status: 'APPLICATION_CREATED' as const, commissionAmt:  7200, commissionStatus: 'PENDING'  as const },
      { customerName: 'Rohan D.',   customerMobile: '+919812340003', loanType: LoanType.BUSINESS_LOAN,  amountRequested: 2500000, status: 'CONVERTED'           as const, commissionAmt: 37500, commissionStatus: 'PAID'     as const },
      { customerName: 'Kavita S.',  customerMobile: '+919812340004', loanType: LoanType.CREDIT_CARD,    amountRequested:       0, status: 'CONVERTED'           as const, commissionAmt:  1500, commissionStatus: 'APPROVED' as const },
      { customerName: 'Vikas R.',   customerMobile: '+919812340005', loanType: LoanType.CAR_LOAN,       amountRequested:  900000, status: 'QUALIFIED'           as const, commissionAmt:  6300, commissionStatus: 'PENDING'  as const },
      { customerName: 'Anita J.',   customerMobile: '+919812340006', loanType: LoanType.TWO_WHEELER_LOAN, amountRequested:  120000, status: 'CONVERTED'         as const, commissionAmt:  1440, commissionStatus: 'PAID'     as const },
      { customerName: 'Bhavesh M.', customerMobile: '+919812340007', loanType: LoanType.LOAN_AGAINST_PROPERTY, amountRequested: 8000000, status: 'CONTACTED'    as const, commissionAmt: 64000, commissionStatus: 'PENDING'  as const },
    ];
    for (const seed of demoLeads) {
      const existing = await prisma.lead.findFirst({
        where: { partnerId: partnerProfile.id, customerMobile: seed.customerMobile },
      });
      if (existing) continue;

      // For CONVERTED, also create a DISBURSED application so leaderboard "disbursed" metric works.
      let applicationId: string | undefined;
      if (seed.status === 'CONVERTED' && seed.loanType !== LoanType.CREDIT_CARD) {
        const product = productCatalog.find((p) => p.loanType === seed.loanType) || productCatalog[0];
        const app = await prisma.loanApplication.create({
          data: {
            referenceNo: `CRD-APP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            userId: customer.id,                       // tied to demo customer
            productId: product.id,
            lenderId: product.lenderId,
            loanType: seed.loanType,
            amountRequested: seed.amountRequested as any,
            approvedAmount: seed.amountRequested as any,
            tenureMonths: 60,
            status: 'DISBURSED',
            approvedRate: 12.5 as any,
            disbursedAt: new Date(),
          },
        });
        applicationId = app.id;
      }
      const lead = await prisma.lead.create({
        data: {
          partnerId: partnerProfile.id,
          createdById: partner.id,
          customerName: seed.customerName,
          customerMobile: seed.customerMobile,
          loanType: seed.loanType,
          amountRequested: seed.amountRequested as any,
          status: seed.status,
          applicationId,
        },
      });
      await prisma.commission.create({
        data: {
          partnerId: partnerProfile.id,
          leadId: lead.id,
          amount: seed.commissionAmt as any,
          payoutPct: seed.loanType === LoanType.CREDIT_CARD ? null : 1 as any,
          status: seed.commissionStatus,
          paidAt: seed.commissionStatus === 'PAID' ? new Date() : null,
        },
      });
    }
    console.log(`→ demo leads + commissions seeded for partner ${partnerProfile.partnerCode}`);
  }

  console.log(`✓ seed done — admin=${adminEmail}, customer=customer@credupe.local (Customer@123), partner=partner@credupe.local (Partner@123)`);
  console.log(`  lenders=${lenders.length}, products=${productSeeds.length}`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
