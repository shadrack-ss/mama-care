import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Sse } from '@nestjs/common';
import type { AmendReferralRequest, CancelReferralRequest, CloseRequest, ReferralStreamEvent } from '@mama-care/shared';
import type { Observable } from 'rxjs';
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

  /**
   * Server-sent events: one `referralStreamEvent` per referral when its state, level or next due
   * time changes, so timers on screen come from the server, never the phone clock. Send the token
   * in the Authorization header (fetch streaming); it is never accepted in the URL, where it would
   * be logged. Declared before ':id' so "stream" is not parsed as an id.
   */
  @Sse('stream')
  stream(@CurrentUser() user: AuthUser): Observable<{ type: string; data: ReferralStreamEvent }> {
    return this.referrals.stream(user);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.referrals.detail(user, id);
  }

  @Put(':id')
  amend(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('PUT /referrals/:id')) body: AmendReferralRequest) {
    return this.referrals.amend(user, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /referrals/:id/cancel')) body: CancelReferralRequest) {
    return this.referrals.cancel(user, id, body);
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
