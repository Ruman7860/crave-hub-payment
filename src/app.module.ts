import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { JwtModule } from '@nestjs/jwt';
import { PrismaModule } from 'prisma/prisma.module';
import { JwtStrategy } from './common/strategies/jwt.strategy';
import { PaymentModule } from './payment/payment.module';
import { WebhookModule } from './webhook/webhook.module';
import { RabbitmqModule } from './rabbitmq/rabbitmq.module';
import { OutboxModule } from './outbox/outbox.module';
import { ProvidersModule } from './providers/providers.module';
import { ProcessedEventsModule } from './processed-events/processed-events.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
    PrismaModule,
    PaymentModule,
    WebhookModule,
    RabbitmqModule,
    OutboxModule,
    ProvidersModule,
    ProcessedEventsModule,
    ReconciliationModule,
  ],
  providers: [JwtStrategy],
})
export class AppModule {}
