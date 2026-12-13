import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AdminModule } from './admin/admin.module';
import { CommunityModule } from './community/community.module';
import { FamilyModule } from './family/family.module';
import { AuditModule } from './audit/audit.service';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { ErrorFilter } from './common/error.filter';
import { HealthController } from './health/health.controller';
import { MothersModule } from './mothers/mothers.module';
import { PrismaModule } from './prisma/prisma.service';
import { ReferralModule } from './referral/referral.module';
import { WorkerModule } from './worker.module';

/**
 * RUN_WORKER=true runs the escalation worker inside this process, so one always-on service is enough for a small
 * deployment. Escalation state still lives in the database and steps are claimed with FOR UPDATE SKIP LOCKED, so a
 * separate `worker.ts` process can run beside it, or instead of it, without any step firing twice (SDD 9.1).
 */
const embeddedWorker = process.env.RUN_WORKER === 'true' ? [WorkerModule] : [];

/** Modular monolith (SDD 3.2). Every route needs a token unless marked @Public(). */
@Module({
  imports: [PrismaModule, AuditModule, MothersModule, ReferralModule, AdminModule, FamilyModule, CommunityModule, ...embeddedWorker],
  controllers: [HealthController, AuthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule {}
