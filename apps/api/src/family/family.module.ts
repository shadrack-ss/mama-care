import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.service';
import { NotificationModule } from '../notifications/notification.service';
import { FamilyController } from './family.controller';
import { FamilyService } from './family.service';

@Module({
  imports: [AuditModule, NotificationModule],
  controllers: [FamilyController],
  providers: [FamilyService],
})
export class FamilyModule {}
