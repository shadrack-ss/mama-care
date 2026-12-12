import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.service';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.service';
import { ReferralModule } from './referral/referral.module';

/** Modular monolith (SDD 3.2). Sync, notification and config modules are added next. */
@Module({
  imports: [PrismaModule, AuditModule, ReferralModule],
  controllers: [HealthController],
})
export class AppModule {}
