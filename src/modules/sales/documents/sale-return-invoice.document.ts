import {
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../../documents/document-kind.js';
import { DocumentLayoutService } from '../../documents/document-layout.service.js';
import { amountsOf } from '../../purchases/services/purchase-support.js';
import { SaleReturnsService } from '../services/sale-returns.service.js';
import { invoiceContent } from '../../purchases/documents/invoice-content.js';

const params = z.object({ returnId: z.uuid() }).strict();

type Params = z.infer<typeof params>;

/** `sale-returns.invoice`: the invoice of goods a customer brought back. */
@Injectable()
export class SaleReturnInvoiceDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'sale-returns.invoice';
  readonly description = 'Invoice of a sale return';
  readonly formats = ['pdf'] as const;
  readonly permission = 'sale_returns:export' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly service: SaleReturnsService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Only those of the requester's branches. */
  async prepare({ params: request, scope }: DocumentRequest<Params>) {
    await this.service.load(scope, request.returnId);
    return request;
  }

  async generate({
    params: request,
  }: DocumentContext<Params>): Promise<GeneratedDocument> {
    const row = await this.service.row(request.returnId);
    if (!row) throw new NotFoundException('Sale return not found.');
    const format = await this.layout.formatter();
    return {
      fileName: `sale-return-${row.number}`,
      buffer: await this.layout.render({
        title: 'Sale return',
        subtitle: row.number,
        branchId: row.branchId,
        content: invoiceContent(format, {
          fields: [
            ['Date', format.date(row.date, { calendar: true })],
            ['Customer', row.customer.name],
            ['Phone', row.customer.phone],
          ],
          items: row.items.map((item) => ({
            ...item,
            unitPrice: item.lineTotal.div(item.quantity),
          })),
          amounts: amountsOf(row, row.settledAmount),
          paidLabel: 'Refunded or deducted',
          note: row.note,
          preparedBy: row.createdBy?.name,
        }),
      }),
    };
  }
}
