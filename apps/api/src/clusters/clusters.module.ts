import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GeoModule } from '../geo/geo.module.js';
import { ClustersController } from './clusters.controller.js';
import { ClustersService } from './clusters.service.js';

@Module({
  imports: [AuthModule, GeoModule],
  controllers: [ClustersController],
  providers: [ClustersService],
})
export class ClustersModule {}
