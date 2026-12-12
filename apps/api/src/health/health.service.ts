import { Injectable } from '@nestjs/common';
import type { HealthCheckResponse } from '@travel-planner/shared';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  async check(): Promise<HealthCheckResponse> {
    const timestamp = new Date().toISOString();
    const uptimeSeconds = Math.round(process.uptime());

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'connected', timestamp, uptimeSeconds };
    } catch {
      return {
        status: 'degraded',
        database: 'disconnected',
        timestamp,
        uptimeSeconds,
      };
    }
  }
}
