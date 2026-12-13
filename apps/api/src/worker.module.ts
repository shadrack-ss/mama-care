import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.service';
import { EscalationWorker } from './escalation/escalation.worker';
import { NotificationModule } from './notifications/notification.service';
import { SmsDispatcher } from './notifications/sms-dispatcher';
import { PrismaModule } from './prisma/prisma.service';

@Module({ imports: [PrismaModule, AuditModule, NotificationModule], providers: [EscalationWorker, SmsDispatcher] })
export class WorkerModule {}
