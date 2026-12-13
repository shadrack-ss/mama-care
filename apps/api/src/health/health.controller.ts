import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/current-user';
import { smsStatus } from '../notifications/sms-policy';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;
    // `worker` says whether THIS process runs the escalation loop; a separate worker process is not visible here.
    return { status: 'ok', time: new Date().toISOString(), worker: process.env.RUN_WORKER === 'true' ? 'in-process' : 'not-in-this-process', sms: smsStatus() };
  }
}
