import { Module } from '@nestjs/common';
import { RabbitmqService } from './rabbitmq.service';
import { OrderEventConsumer } from './consumers/order-event.consumer';
import { ProcessedEventsModule } from '../processed-events/processed-events.module';
import { ProvidersModule } from '../providers/providers.module';

@Module({
  imports: [ProcessedEventsModule, ProvidersModule],
  providers: [RabbitmqService, OrderEventConsumer],
  exports: [RabbitmqService],
})
export class RabbitmqModule {}
