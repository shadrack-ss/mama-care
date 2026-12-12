import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.service';
import { NotificationModule } from '../notifications/notification.service';
import { ChainsService } from './chains.service';
import { ReferralController } from './referral.controller';
import { ReferralService } from './referral.service';

@Module({
  imports: [AuditModule, NotificationModule],
  controllers: [ReferralController],
  providers: [ReferralService, ChainsService],
  exports: [ReferralService, ChainsService],
})
export class ReferralModule {}
