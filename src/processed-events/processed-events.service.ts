import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma.service';

@Injectable()
export class ProcessedEventsService {
  private readonly logger = new Logger(ProcessedEventsService.name);

  constructor(private readonly prisma: PrismaService) { }

  async isProcessed(eventId: string): Promise<boolean> {
    const existing = await this.prisma.processedEvent.findUnique({
      where: { eventId },
    });

    return !!existing;
  }

  async markProcessed(eventId: string, eventType: string): Promise<void> {
    await this.prisma.processedEvent.create({
      data: {
        eventId,
        eventType,
      },
    });

    this.logger.log(`Marked event ${eventId} (${eventType}) as processed`);
  }
}
