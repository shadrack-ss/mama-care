import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.service';
import { EscalationWorker } from './escalation/escalation.worker';
import { PrismaModule } from './prisma/prisma.service';

@Module({ imports: [PrismaModule, AuditModule], providers: [EscalationWorker] })
export class WorkerModule {}
