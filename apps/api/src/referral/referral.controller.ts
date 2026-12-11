import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import type { CloseRequest } from '@mama-care/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { ContractBody } from '../common/zod.pipe';
import { ReferralService, type CreateReferralRequest } from './referral.service';

/** Identity always comes from the token; request bodies never say who is acting (contract v2). */
@Controller('referrals')
export class ReferralController {
  constructor(private readonly referrals: ReferralService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('direction') direction?: string) {
    return this.referrals.list(user, direction);
  }

  @Post()
  @HttpCode(200)
  create(@CurrentUser() user: AuthUser, @Body(new ContractBody('POST /referrals')) body: CreateReferralRequest) {
    return this.referrals.create(user, body);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.referrals.detail(user, id);
  }

  @Post(':id/acknowledge')
  @HttpCode(200)
  acknowledge(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ContractBody('POST /referrals/:id/acknowledge')) _body: Record<string, never>,
  ) {
    return this.referrals.acknowledge(user, id);
  }

  @Post(':id/arrive')
  @HttpCode(200)
  arrive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.referrals.arrive(user, id);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ContractBody('POST /referrals/:id/close')) body: CloseRequest,
  ) {
    return this.referrals.close(user, id, body);
  }
}
