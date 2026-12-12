import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.service';
import { FlagsService } from './flags.service';
import { MothersController } from './mothers.controller';
import { MothersService } from './mothers.service';
import { RiskService } from './risk.service';

@Module({
  imports: [AuditModule],
  controllers: [MothersController],
  providers: [MothersService, FlagsService, RiskService],
  exports: [MothersService, RiskService],
})
export class MothersModule {}
