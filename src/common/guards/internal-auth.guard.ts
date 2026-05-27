import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

@Injectable()
export class InternalAuthGuard implements CanActivate {
  private readonly serviceToken: string;

  constructor(private readonly configService: ConfigService) {
    this.serviceToken = this.configService.get<string>(
      'INTERNAL_SERVICE_TOKEN',
      '',
    );
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const token = request.headers['x-service-token'] as string;

    if (!token || token !== this.serviceToken) {
      throw new UnauthorizedException('Invalid or missing service token');
    }

    return true;
  }
}
