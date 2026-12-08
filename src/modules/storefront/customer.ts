import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { CustomerAccount } from '@prisma/client';
import type { Request } from 'express';
import { CustomerSessions } from './customer-sessions.service.js';

/** The signed-in storefront customer. */
export type Customer = CustomerAccount & { sessionId: string };
type CustomerRequest = Request & { customer?: Customer };

/**
 * For `@Public()` storefront routes that need a signed-in customer. Staff
 * tokens do not work here, nor customers' tokens anywhere else.
 */
@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private readonly sessions: CustomerSessions) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CustomerRequest>();
    const [scheme, token] = (request.get('authorization') ?? '').split(' ');
    const customer =
      scheme.toLowerCase() === 'bearer' && token
        ? await this.sessions.find(token)
        : null;
    if (!customer) throw new UnauthorizedException('Please sign in.');
    request.customer = customer;
    return true;
  }
}

export const CurrentCustomer = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Customer =>
    context.switchToHttp().getRequest<CustomerRequest>().customer!,
);
