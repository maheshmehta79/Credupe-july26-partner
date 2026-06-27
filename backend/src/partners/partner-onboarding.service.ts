import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role, KycStatus, PartnerOnboardingStep, DocumentTag, DocumentStatus } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  FinalizePartnerOnboardingDto,
  RequestPartnerOtpDto,
  StartPartnerOnboardingDto,
  VerifyPartnerOtpDto,
} from './dto/onboarding.dto';

interface OnboardingTokenPayload {
  email: string;
  mobile: string;
  contactPerson: string;
  mobileVerified: boolean;
  emailVerified: boolean;
}

@Injectable()
export class PartnerOnboardingService {
  private readonly logger = new Logger(PartnerOnboardingService.name);
  // 30-minute onboarding session token
  private readonly TOKEN_TTL_SEC = 1800;
  private readonly TOKEN_AUDIENCE = 'partner-onboarding';

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  // ─── Step 1: start (capture contact + issue session token) ────────────────
  async start(dto: StartPartnerOnboardingDto) {
    const existingUser = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existingUser && existingUser.role === Role.PARTNER) {
      throw new ConflictException(
        'A partner account with this email already exists. Please log in instead.',
      );
    }
    const existingMobile = await this.prisma.user.findFirst({
      where: { mobile: dto.mobile, role: Role.PARTNER },
    });
    if (existingMobile) {
      throw new ConflictException(
        'A partner account with this mobile already exists. Please log in instead.',
      );
    }

    const token = this.signOnboardingToken({
      email: dto.email.toLowerCase().trim(),
      mobile: dto.mobile,
      contactPerson: dto.contactPerson,
      mobileVerified: false,
      emailVerified: false,
    });
    return { onboardingToken: token, expiresInSec: this.TOKEN_TTL_SEC };
  }

  // ─── Step 2: request OTP for either channel ──────────────────────────────
  async requestOtp(dto: RequestPartnerOtpDto & { onboardingToken: string }) {
    const session = this.verifyOnboardingToken(dto.onboardingToken);
    // Channel destination must match session
    if (dto.channel === 'mobile' && dto.destination !== session.mobile) {
      throw new BadRequestException('Mobile mismatch with onboarding session');
    }
    if (dto.channel === 'email' && dto.destination.toLowerCase() !== session.email) {
      throw new BadRequestException('Email mismatch with onboarding session');
    }

    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    const codeHash = this.hashToken(code);
    await this.prisma.otpCode.create({
      data: {
        channel: dto.channel,
        destination: dto.destination,
        codeHash,
        purpose: 'partner-onboarding',
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      },
    });

    // MOCKED: SMS/email providers not wired. Log + (in dev) echo for QA.
    const devExposeOtp = (process.env.NODE_ENV || 'development') !== 'production';
    this.logger.log(`[partner-otp ${dto.channel}] dest=${dto.destination} code=${code} (mock)`);
    return {
      channel: dto.channel,
      destination: dto.destination,
      expiresInSec: 300,
      ...(devExposeOtp ? { devOtp: code } : {}),
    };
  }

  // ─── Step 3: verify OTP → flip flag in session token ─────────────────────
  async verifyOtp(dto: VerifyPartnerOtpDto) {
    const session = this.verifyOnboardingToken(dto.onboardingToken);

    const row = await this.prisma.otpCode.findFirst({
      where: {
        channel: dto.channel,
        destination: dto.destination,
        purpose: 'partner-onboarding',
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) throw new UnauthorizedException('No valid OTP — request a new code');
    if (row.attempts >= 5) throw new UnauthorizedException('Too many attempts');

    const ok = row.codeHash === this.hashToken(dto.code);
    await this.prisma.otpCode.update({
      where: { id: row.id },
      data: { attempts: { increment: 1 }, consumedAt: ok ? new Date() : null },
    });
    if (!ok) throw new UnauthorizedException('Incorrect OTP');

    const updated: OnboardingTokenPayload = {
      ...session,
      mobileVerified: dto.channel === 'mobile' ? true : session.mobileVerified,
      emailVerified: dto.channel === 'email' ? true : session.emailVerified,
    };
    return {
      onboardingToken: this.signOnboardingToken(updated),
      mobileVerified: updated.mobileVerified,
      emailVerified: updated.emailVerified,
      bothVerified: updated.mobileVerified && updated.emailVerified,
    };
  }

  // ─── Step 4: finalize — create user, partner profile, partner code ────────
  async finalize(dto: FinalizePartnerOnboardingDto, ctx: { ip?: string; userAgent?: string }) {
    const session = this.verifyOnboardingToken(dto.onboardingToken);
    if (!session.mobileVerified || !session.emailVerified) {
      throw new BadRequestException('Both mobile and email must be verified before finalising');
    }

    const existingUser = await this.prisma.user.findUnique({ where: { email: session.email } });
    if (existingUser) {
      throw new ConflictException('Email already registered');
    }

    const salt = Number(process.env.BCRYPT_SALT_ROUNDS || 10);
    // Allow optional password — fall back to a strong random one (partner can use OTP login).
    const password = dto.password || randomBytes(12).toString('base64url');
    const passwordHash = await bcrypt.hash(password, salt);

    const partnerCode = await this.generatePartnerCode();
    const panLast4 = dto.panNumber ? dto.panNumber.slice(-4) : undefined;

    const bankAccount =
      dto.bankName || dto.accountNumber
        ? {
            accountHolder: dto.accountHolder || dto.businessName,
            accountNumber: dto.accountNumber,
            ifsc: dto.ifsc,
            bankName: dto.bankName,
          }
        : undefined;

    const hasKycDocs = !!(dto.kycDocuments && dto.kycDocuments.length);
    const hasBank = !!bankAccount;
    const onboardingStep: PartnerOnboardingStep = hasKycDocs && hasBank
      ? PartnerOnboardingStep.COMPLETE
      : hasKycDocs
      ? PartnerOnboardingStep.BANK_DETAILS
      : PartnerOnboardingStep.BUSINESS_DETAILS;
    // KYC review still required even when docs are present — defaults to PENDING.
    const kycStatus: KycStatus = KycStatus.PENDING;

    const user = await this.prisma.user.create({
      data: {
        email: session.email,
        mobile: session.mobile,
        passwordHash,
        role: Role.PARTNER,
        lastLoginAt: new Date(),
        partnerProfile: {
          create: {
            partnerCode,
            businessName: dto.businessName,
            contactPerson: session.contactPerson,
            email: session.email,
            mobile: session.mobile,
            gstNumber: dto.gstNumber,
            panNumber: dto.panNumber,
            panLast4,
            city: dto.city,
            state: dto.state,
            pincode: dto.pincode,
            address: dto.address,
            bankAccount: bankAccount as any,
            kycStatus,
            onboardingStep,
            mobileVerifiedAt: new Date(),
            emailVerifiedAt: new Date(),
            agreementSignedAt: new Date(),
            activatedAt: onboardingStep === PartnerOnboardingStep.COMPLETE ? new Date() : null,
          },
        },
      },
      include: { partnerProfile: true },
    });

    // Create Document rows for any KYC files attached during the wizard. Storage
    // is mocked for now — we record the file metadata so admins can review later.
    if (dto.kycDocuments?.length) {
      const userId = user.id;
      await this.prisma.$transaction(
        dto.kycDocuments.map((d) => {
          const safeName = d.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
          const storageKey = `kyc/${userId}/${Date.now()}-${d.tag}-${safeName}`;
          return this.prisma.document.create({
            data: {
              ownerUserId: userId,
              fileName: d.fileName,
              mimeType: d.mimeType,
              sizeBytes: d.sizeBytes,
              storageKey,
              tag: DocumentTag.KYC,
              status: DocumentStatus.UPLOADED,
              createdBy: userId,
              updatedBy: userId,
            },
          });
        }),
      );
    }

    await this.audit.record({
      actorId: user.id,
      action: 'PARTNER_ONBOARDED',
      entityType: 'PartnerProfile',
      entityId: user.partnerProfile!.id,
      metadata: { partnerCode },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });

    // Issue platform tokens (auto-login)
    const accessToken = this.jwt.sign(
      { sub: user.id, email: user.email, role: user.role },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: Number(process.env.JWT_ACCESS_TTL || 900) },
    );
    const refreshTTL = Number(process.env.JWT_REFRESH_TTL || 2592000);
    const refreshRaw = randomBytes(48).toString('base64url');
    const refreshToken = this.jwt.sign(
      { sub: user.id, jti: refreshRaw },
      { secret: process.env.JWT_REFRESH_SECRET, expiresIn: refreshTTL },
    );
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(refreshToken),
        expiresAt: new Date(Date.now() + refreshTTL * 1000),
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: Number(process.env.JWT_ACCESS_TTL || 900),
      user: { id: user.id, email: user.email, role: user.role },
      partner: {
        id: user.partnerProfile!.id,
        partnerCode,
        businessName: dto.businessName,
        onboardingStep,
        tier: user.partnerProfile!.tier,
      },
      // Surface the generated password once when caller didn't provide one — partner
      // can change it later from the dashboard.
      ...(dto.password ? {} : { generatedPassword: password }),
    };
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────
  private signOnboardingToken(payload: OnboardingTokenPayload): string {
    // Strip any iat/exp/aud that may have leaked in from a verified token.
    const clean: OnboardingTokenPayload = {
      email: payload.email,
      mobile: payload.mobile,
      contactPerson: payload.contactPerson,
      mobileVerified: payload.mobileVerified,
      emailVerified: payload.emailVerified,
    };
    return this.jwt.sign(
      { ...clean, aud: this.TOKEN_AUDIENCE },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: this.TOKEN_TTL_SEC },
    );
  }

  private verifyOnboardingToken(token: string): OnboardingTokenPayload {
    try {
      const decoded = this.jwt.verify<OnboardingTokenPayload & { aud: string }>(token, {
        secret: process.env.JWT_ACCESS_SECRET,
      });
      if (decoded.aud !== this.TOKEN_AUDIENCE) {
        throw new Error('Invalid token audience');
      }
      return decoded;
    } catch {
      throw new UnauthorizedException('Onboarding session expired — please start again');
    }
  }

  private async generatePartnerCode(): Promise<string> {
    // Format: CRD-PAxxxxx (5-digit, monotonically increasing).
    // We compute the next id by reading the current max code; if none, start at 1.
    const last = await this.prisma.partnerProfile.findFirst({
      where: { partnerCode: { startsWith: 'CRD-PA' } },
      orderBy: { partnerCode: 'desc' },
      select: { partnerCode: true },
    });
    let next = 1;
    if (last?.partnerCode) {
      const tail = parseInt(last.partnerCode.replace('CRD-PA', ''), 10);
      if (!isNaN(tail)) next = tail + 1;
    }
    // Avoid collisions if two finalize calls race (rare in preview env).
    for (let i = 0; i < 5; i++) {
      const candidate = `CRD-PA${String(next + i).padStart(5, '0')}`;
      const exists = await this.prisma.partnerProfile.findUnique({ where: { partnerCode: candidate } });
      if (!exists) return candidate;
    }
    // Fallback: random
    return `CRD-PA${String(randomInt(10000, 99999))}`;
  }

  private hashToken(raw: string) {
    return createHash('sha256').update(raw).digest('hex');
  }
}
