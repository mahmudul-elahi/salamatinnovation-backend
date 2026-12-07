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
import { amountsOf } from '../services/purchase-support.js';
import { PurchaseReturnsService } from '../services/purchase-returns.service.js';
import { invoiceContent } from './invoice-content.js';

const params = z.object({ returnId: z.uuid() }).strict();

type Params = z.infer<typeof params>;

/** `purchase-returns.invoice`: the invoice of goods returned to a supplier. */
@Injectable()
export class PurchaseReturnInvoiceDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'purchase-returns.invoice';
  readonly description = 'Invoice of a purchase return';
  readonly formats = ['pdf'] as const;
  readonly permission = 'purchase_returns:export' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly service: PurchaseReturnsService,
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
    if (!row) throw new NotFoundException('Purchase return not found.');
    const format = await this.layout.formatter();
    return {
      fileName: `purchase-return-${row.number}`,
      buffer: await this.layout.render({
        title: 'Purchase return',
        subtitle: row.number,
        branchId: row.branchId,
        content: invoiceContent(format, {
          fields: [
            ['Date', format.date(row.date, { calendar: true })],
            ['Supplier', row.supplier.businessName ?? row.supplier.name],
            ['Phone', row.supplier.phone],
          ],
          items: row.items,
          amounts: amountsOf(row, row.settledAmount),
          paidLabel: 'Refunded or deducted',
          note: row.note,
          preparedBy: row.createdBy?.name,
        }),
      }),
    };
  }
}
