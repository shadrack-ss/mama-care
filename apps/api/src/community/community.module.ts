import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.service';
import { CommunityController } from './community.controller';
import { CommunityService } from './community.service';

@Module({ imports: [AuditModule], controllers: [CommunityController], providers: [CommunityService] })
export class CommunityModule {}
