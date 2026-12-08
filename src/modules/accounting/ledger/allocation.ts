import { BadRequestException } from '@nestjs/common';
import { Decimal } from 'decimal.js';

/** A sale, purchase or other document that still has something to pay. */
export interface OpenDocument {
  /** Settlement kind, e.g. SALE. */
  type: string;
  id: string;
  /** As printed, e.g. "PS-000123". */
  number: string;
  date: Date;
  /** Its number's sequence value: same-day documents are paid in this order. */
  sequence: number;
  total: Decimal;
  paid: Decimal;
}

/** A document the client chose to pay, with how much. */
export interface RequestedAllocation {
  documentType: string;
  documentId: string;
  amount: Decimal;
}

export interface PlannedAllocation {
  document: OpenDocument;
  amount: Decimal;
}

export interface AllocationPlan {
  allocations: PlannedAllocation[];
  /** Everything put towards documents. */
  settled: Decimal;
  /** The earlier advance used (it pays first). */
  advanceUsed: Decimal;
  /** New money left over, kept as an advance. */
  advanceCreated: Decimal;
}

export const dueOf = (doc: OpenDocument): Decimal =>
  Decimal.max(0, doc.total.minus(doc.paid));

/** Oldest first: by date, then number, as Laravel (date, then id). */
export function compareDocuments(a: OpenDocument, b: OpenDocument): number {
  return (
    a.date.getTime() - b.date.getTime() ||
    a.sequence - b.sequence ||
    a.type.localeCompare(b.type) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * How a payment is spread (Laravel applyCustomerPayment): the contact's
 * unused advance and the new money together pay the due documents, oldest
 * first, the advance being used up first; what is left of the new money
 * becomes an advance. With `requested`, only those documents are paid, each
 * with the amount asked; the rest still becomes an advance.
 */
export function planAllocation(input: {
  amount: Decimal;
  advance: Decimal;
  documents: OpenDocument[];
  requested?: RequestedAllocation[];
}): AllocationPlan {
  const amount = new Decimal(input.amount);
  const advance = Decimal.max(0, input.advance);
  if (amount.isNegative()) {
    throw new BadRequestException('amount cannot be negative.');
  }
  const documents = [...input.documents].sort(compareDocuments);
  const available = amount.plus(advance);

  let allocations: PlannedAllocation[];
  if (input.requested) {
    allocations = chosen(documents, input.requested);
    const total = sum(allocations.map((a) => a.amount));
    if (total.gt(available)) {
      throw new BadRequestException(
        `The allocations add up to ${total.toFixed(2)}, more than the ${amount.toFixed(2)} paid${advance.gt(0) ? ` and the ${advance.toFixed(2)} advance` : ''}.`,
      );
    }
  } else {
    allocations = [];
    let left = available;
    for (const document of documents) {
      if (left.lte(0)) break;
      const due = dueOf(document);
      if (due.lte(0)) continue;
      const take = Decimal.min(due, left);
      allocations.push({ document, amount: take });
      left = left.minus(take);
    }
  }

  const settled = sum(allocations.map((a) => a.amount));
  const advanceUsed = Decimal.min(advance, settled);
  return {
    allocations,
    settled,
    advanceUsed,
    advanceCreated: amount.minus(settled.minus(advanceUsed)),
  };
}

function chosen(
  documents: OpenDocument[],
  requested: RequestedAllocation[],
): PlannedAllocation[] {
  const byKey = new Map(documents.map((d) => [`${d.type}:${d.id}`, d]));
  const seen = new Set<string>();
  const picked = requested.map((request, index) => {
    const key = `${request.documentType}:${request.documentId}`;
    const label = `allocations[${index}]`;
    if (seen.has(key)) {
      throw new BadRequestException(`${label}: the document is listed twice.`);
    }
    seen.add(key);
    const document = byKey.get(key);
    if (!document) {
      throw new BadRequestException(
        `${label}: not a due ${request.documentType} of this contact in this branch.`,
      );
    }
    const amount = new Decimal(request.amount);
    if (amount.lte(0)) {
      throw new BadRequestException(`${label}: amount must be above 0.`);
    }
    const due = dueOf(document);
    if (amount.gt(due)) {
      throw new BadRequestException(
        `${label}: ${document.number} has ${due.toFixed(2)} due; ${amount.toFixed(2)} is more.`,
      );
    }
    return { document, amount };
  });
  return picked.sort((a, b) => compareDocuments(a.document, b.document));
}

export const sum = (values: Decimal[]): Decimal =>
  values.reduce((total, v) => total.plus(v), new Decimal(0));

/**
 * Splits an amount by weight into parts of whole paisa that add up to it
 * exactly. An amount no larger than the weights' sum never gives a part
 * larger than its weight.
 */
export function splitMoney(total: Decimal, weights: Decimal[]): Decimal[] {
  const all = sum(weights);
  if (all.isZero()) return weights.map(() => new Decimal(0));
  let before = new Decimal(0);
  let given = new Decimal(0);
  return weights.map((weight) => {
    before = before.plus(weight);
    const upTo = total
      .times(before)
      .div(all)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const part = upTo.minus(given);
    given = upTo;
    return part;
  });
}
