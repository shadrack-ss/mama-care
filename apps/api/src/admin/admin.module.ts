import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.service';
import { ReferralModule } from '../referral/referral.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [AuditModule, ReferralModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
