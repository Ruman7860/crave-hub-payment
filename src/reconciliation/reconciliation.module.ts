import { Module } from '@nestjs/common';
import { ReconciliationService } from './reconciliation.service';
import { ProvidersModule } from '../providers/providers.module';

@Module({
  imports: [ProvidersModule],
  providers: [ReconciliationService],
})
export class ReconciliationModule {}
