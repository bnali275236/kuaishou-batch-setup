import { Module } from '@nestjs/common';
import { ManageModule } from '../manage/manage.module';
import { ReportModule } from '../report/report.module';
import { OptimizeController } from './optimize.controller';
import { OptimizeService } from './optimize.service';

@Module({
  imports: [ManageModule, ReportModule],
  controllers: [OptimizeController],
  providers: [OptimizeService],
  exports: [OptimizeService],
})
export class OptimizeModule {}
