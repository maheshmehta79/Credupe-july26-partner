import { Body, Controller, Headers, HttpCode, HttpStatus, Ip, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/roles.decorator';
import { PartnerOnboardingService } from './partner-onboarding.service';
import {
  FinalizePartnerOnboardingDto,
  RequestPartnerOtpDto,
  StartPartnerOnboardingDto,
  VerifyPartnerOtpDto,
} from './dto/onboarding.dto';

@ApiTags('Partner Onboarding')
@Controller('partner-onboarding')
export class PartnerOnboardingController {
  constructor(private readonly svc: PartnerOnboardingService) {}

  @Public() @Post('start') @HttpCode(HttpStatus.OK)
  start(@Body() dto: StartPartnerOnboardingDto) {
    return this.svc.start(dto);
  }

  @Public() @Post('otp/request') @HttpCode(HttpStatus.OK)
  requestOtp(@Body() dto: RequestPartnerOtpDto) {
    return this.svc.requestOtp(dto);
  }

  @Public() @Post('otp/verify') @HttpCode(HttpStatus.OK)
  verifyOtp(@Body() dto: VerifyPartnerOtpDto) {
    return this.svc.verifyOtp(dto);
  }

  @Public() @Post('finalize') @HttpCode(HttpStatus.CREATED)
  finalize(
    @Body() dto: FinalizePartnerOnboardingDto,
    @Ip() ip: string,
    @Headers('user-agent') ua: string,
  ) {
    return this.svc.finalize(dto, { ip, userAgent: ua });
  }
}
