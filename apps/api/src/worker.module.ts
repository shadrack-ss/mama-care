import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.service';
import { EscalationWorker } from './escalation/escalation.worker';
import { NotificationModule } from './notifications/notification.service';
import { SmsDispatcher } from './notifications/sms-dispatcher';
import { ReminderWorker } from './reminders/reminder.worker';
import { PrismaModule } from './prisma/prisma.service';

@Module({ imports: [PrismaModule, AuditModule, NotificationModule], providers: [EscalationWorker, SmsDispatcher, ReminderWorker] })
export class WorkerModule {}
