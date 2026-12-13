import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.service';
import { NotificationModule } from '../notifications/notification.service';
import { AccessService } from './access.service';
import { MessagingService } from './messaging.service';
import { FlagsService } from './flags.service';
import { MothersController } from './mothers.controller';
import { MothersService } from './mothers.service';
import { RiskService } from './risk.service';

@Module({
  imports: [AuditModule, NotificationModule],
  controllers: [MothersController],
  providers: [MothersService, FlagsService, RiskService, AccessService, MessagingService],
  exports: [MothersService, RiskService, AccessService],
})
export class MothersModule {}
