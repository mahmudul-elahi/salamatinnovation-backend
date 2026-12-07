import { invoiceRows } from '../../../../../src/modules/purchases/documents/invoice-content.js';

const item = {
  variantId: 'v1',
  quantity: 2,
  serialUnit: null,
  variant: { sku: 'C-1', name: null, product: { name: 'Charger' } },
};

describe('invoiceRows', () => {
  it('joins units of one variant at one price', () => {
    const rows = invoiceRows([
      { ...item, unitPrice: '50' },
      { ...item, quantity: 1, unitPrice: '50' },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity).toBe(3);
    expect(rows[0].total.toFixed(2)).toBe('150.00');
  });

  it('keeps a line total that is not quantity x price', () => {
    const [row] = invoiceRows([
      { ...item, unitPrice: '66.665', lineTotal: '133.33' },
    ]);
    expect(row.unitPrice).toBe('66.67');
    expect(row.total.toFixed(2)).toBe('133.33');
  });
});
