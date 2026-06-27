import { ApiProperty } from '@nestjs/swagger';
import { CommissionType } from '@prisma/client';
import { IsBoolean, IsEnum, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class UpsertCommissionRuleDto {
  @ApiProperty({ enum: CommissionType }) @IsEnum(CommissionType) ruleType: CommissionType;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) @Max(100) payoutPct?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) flatAmount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) minAmount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) maxAmount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() active?: boolean;
}
