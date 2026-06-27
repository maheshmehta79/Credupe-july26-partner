import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, Length, Matches, ValidateNested } from 'class-validator';

export class RequestPartnerOtpDto {
  @ApiProperty({ enum: ['mobile', 'email'] })
  @IsIn(['mobile', 'email'])
  channel: 'mobile' | 'email';

  @ApiProperty({ description: 'E.164 mobile (+91…) when channel=mobile, email when channel=email' })
  @IsString() @IsNotEmpty()
  destination: string;

  /** Session token returned from /onboard/start, threaded through every step. */
  @ApiProperty() @IsString() @IsNotEmpty() onboardingToken: string;
}

export class VerifyPartnerOtpDto {
  @ApiProperty({ enum: ['mobile', 'email'] })
  @IsIn(['mobile', 'email'])
  channel: 'mobile' | 'email';

  @ApiProperty() @IsString() @IsNotEmpty() destination: string;
  @ApiProperty() @IsString() @Length(4, 8) code: string;

  /** Onboarding session token returned from /onboard/start. Required to bind verifications together. */
  @ApiProperty() @IsString() @IsNotEmpty() onboardingToken: string;
}

export class StartPartnerOnboardingDto {
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty({ description: '+91XXXXXXXXXX' })
  @Matches(/^\+?\d{10,15}$/) mobile: string;
  @ApiProperty() @IsString() @IsNotEmpty() contactPerson: string;
}

export class PartnerOnboardingKycDocDto {
  @ApiProperty() @IsString() @IsNotEmpty() tag: string;       // PAN | AADHAAR | GST | PHOTO | CHEQUE
  @ApiProperty() @IsString() @IsNotEmpty() fileName: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() mimeType?: string;
  @ApiProperty({ required: false }) @IsOptional() sizeBytes?: number;
}

export class FinalizePartnerOnboardingDto {
  @ApiProperty() @IsString() @IsNotEmpty() onboardingToken: string;
  @ApiProperty() @IsString() @IsNotEmpty() businessName: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() gstNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/) panNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() city?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() state?: string;
  @ApiProperty({ required: false }) @IsOptional() @Matches(/^\d{6}$/) pincode?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() address?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() password?: string;

  // bank
  @ApiProperty({ required: false }) @IsOptional() @IsString() bankName?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() accountHolder?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() accountNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() ifsc?: string;

  /** KYC document metadata captured during the wizard — Document rows are created server-side. */
  @ApiProperty({ required: false, type: [PartnerOnboardingKycDocDto] })
  @IsOptional() @ValidateNested({ each: true }) @Type(() => PartnerOnboardingKycDocDto)
  kycDocuments?: PartnerOnboardingKycDocDto[];
}
