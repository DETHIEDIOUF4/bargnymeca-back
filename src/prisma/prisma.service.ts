import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

function datasourceUrl() {
  const raw = process.env.DATABASE_URL ?? '';
  if (!raw || /connection_limit=/i.test(raw)) return raw;
  return `${raw}${raw.includes('?') ? '&' : '?'}connection_limit=8&pool_timeout=15`;
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super({ datasources: { db: { url: datasourceUrl() } } });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
