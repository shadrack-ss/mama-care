import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AdminModule } from './admin/admin.module';
import { FamilyModule } from './family/family.module';
import { AuditModule } from './audit/audit.service';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { ErrorFilter } from './common/error.filter';
import { HealthController } from './health/health.controller';
import { MothersModule } from './mothers/mothers.module';
import { PrismaModule } from './prisma/prisma.service';
import { ReferralModule } from './referral/referral.module';

/** Modular monolith (SDD 3.2). Every route needs a token unless marked @Public(). */
@Module({
  imports: [PrismaModule, AuditModule, MothersModule, ReferralModule, AdminModule, FamilyModule],
  controllers: [HealthController, AuthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule {}
