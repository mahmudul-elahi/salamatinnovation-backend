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
import { PurchasesService } from '../services/purchases.service.js';
import { invoiceContent } from './invoice-content.js';

const params = z.object({ purchaseId: z.uuid() }).strict();

type Params = z.infer<typeof params>;

/** `purchases.invoice`: a purchase's invoice (Laravel purchase/invoice). */
@Injectable()
export class PurchaseInvoiceDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'purchases.invoice';
  readonly description = 'Invoice of a purchase';
  readonly formats = ['pdf'] as const;
  readonly permission = 'purchases:export' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly service: PurchasesService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Only those of the requester's branches. */
  async prepare({ params: request, scope }: DocumentRequest<Params>) {
    await this.service.load(scope, request.purchaseId);
    return request;
  }

  async generate({
    params: request,
  }: DocumentContext<Params>): Promise<GeneratedDocument> {
    const row = await this.service.row(request.purchaseId);
    if (!row) throw new NotFoundException('Purchase not found.');
    const format = await this.layout.formatter();
    return {
      fileName: `purchase-${row.number}`,
      buffer: await this.layout.render({
        title: 'Purchase',
        subtitle: row.number,
        branchId: row.branchId,
        content: invoiceContent(format, {
          fields: [
            ['Date', format.date(row.date, { calendar: true })],
            ['Supplier', row.supplier?.businessName ?? row.supplier?.name],
            ['Phone', row.supplier?.phone],
            ['Supplier invoice', row.supplierRef],
            ['Bought from', row.boughtFrom],
            ['Paid with', row.paymentMethod?.name],
          ],
          items: row.items,
          amounts: amountsOf(row, row.paidAmount),
          paidLabel: 'Paid',
          note: row.note,
          preparedBy: row.createdBy?.name,
        }),
      }),
    };
  }
}
