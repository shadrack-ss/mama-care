import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Prisma's default interactive-transaction limit is 5 s. Registering a mother and her ANC schedule is
    // many statements in one transaction; over a slower or cold database link that can exceed 5 s and fail
    // with "Transaction not found". A longer limit costs nothing when the database answers quickly.
    super({ transactionOptions: { timeout: 20_000, maxWait: 10_000 } });
  }
  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
