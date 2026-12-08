import { defineEmailTemplate } from '../email-templates/email-template.js';

export const ORDER_PLACED_EMAIL = defineEmailTemplate({
  key: 'orders.placed',
  group: 'orders',
  name: 'Order received',
  description:
    'Sent to the customer after a cash-on-delivery order, or after the first online payment of an order.',
  tags: {
    name: { description: "The customer's name", sample: 'Farhana Akter' },
    number: {
      description: 'The order number',
      sample: 'ORD-20261209-000012',
    },
    total: { description: 'The total', sample: 'BDT 24,999.00' },
    paid: { description: 'Paid so far', sample: 'BDT 5,000.00' },
    due: { description: 'Still to pay', sample: 'BDT 19,999.00' },
    link: {
      description: 'Opens the order on the storefront',
      sample: 'https://shop.example.com/order/successful?invoice=ORD-1',
      required: true,
    },
  },
  subject: 'We received your order {number}',
  body: `<h2 style="color: #1a1a1a; margin-top: 0;">Thank you for your order</h2>
<p>Hello {name},</p>
<p>We received your order <strong>{number}</strong>.</p>
<p>Total: {total}<br>Paid: {paid}<br>To pay: {due}</p>
<p><a href="{link}">See your order</a></p>
<p style="color: #64748b; font-size: 13px;">Anyone with this link can see the order, so keep it to yourself.</p>`,
});
