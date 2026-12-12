import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ReferralService, type CreateReferralInput } from './referral.service';

/**
 * TODO(auth): actorId/deviceId come from the body only until device-bound sessions
 * land (SDD 8.3). Do not expose this controller beyond a trusted network before then.
 */
@Controller('referrals')
export class ReferralController {
  constructor(private readonly referrals: ReferralService) {}

  @Post()
  create(@Body() body: CreateReferralInput) {
    return this.referrals.create(body);
  }

  @Post(':id/acknowledge')
  acknowledge(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { actorId: string; deviceId?: string },
  ) {
    return this.referrals.acknowledge(id, body.actorId, 'APP', body.deviceId);
  }

  @Post(':id/close')
  close(
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      outcome: 'CLOSED' | 'CLOSED_NOT_ARRIVED' | 'CLOSED_UNACKNOWLEDGED';
      actorId: string;
      reason: string;
      deviceId?: string;
    },
  ) {
    return this.referrals.close(id, body.outcome, body.actorId, body.reason, body.deviceId);
  }
}
