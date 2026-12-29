export interface PermissionDefinition {
  /** `resource:action`, e.g. `employees:read`. */
  name: string;
  /** Groups permissions in admin screens. */
  module: string;
  description: string;
}

/**
 * Every permission the app checks. `@RequirePermissions()` only accepts these
 * names, and the seed syncs this list into the `permissions` table, so a new
 * permission is added here and nowhere else.
 */
export const PERMISSIONS = [
  {
    name: 'employees:read',
    module: 'employees',
    description: 'View employees in your branches (salary needs salaries:read)',
  },
  {
    name: 'employees:write',
    module: 'employees',
    description:
      'Add employees and edit them, including their role and branches',
  },
  {
    name: 'employees:delete',
    module: 'employees',
    description: 'Delete employees, which ends their access',
  },
  {
    name: 'employees:read_sensitive',
    module: 'employees',
    description: 'See employee NID and TIN numbers (also needs employees:read)',
  },
  {
    name: 'employee_documents:read',
    module: 'employees',
    description: 'View and download documents on employee records',
  },
  {
    name: 'employee_documents:write',
    module: 'employees',
    description: 'Upload and delete documents on employee records',
  },
  {
    name: 'salaries:read',
    module: 'employees',
    description: 'See employee salaries and salary history',
  },
  {
    name: 'salaries:write',
    module: 'employees',
    description: 'Set employee salaries (also needs employees:write)',
  },
  {
    name: 'departments:read',
    module: 'employees',
    description: 'View departments',
  },
  {
    name: 'departments:write',
    module: 'employees',
    description: 'Create, rename and delete departments',
  },
  {
    name: 'designations:read',
    module: 'employees',
    description: 'View designations (job titles)',
  },
  {
    name: 'designations:write',
    module: 'employees',
    description: 'Create, rename and delete designations',
  },
  {
    name: 'employee_statuses:read',
    module: 'employees',
    description: 'View employee statuses',
  },
  {
    name: 'employee_statuses:write',
    module: 'employees',
    description: 'Create, rename and delete employee statuses',
  },
  {
    name: 'work_shifts:read',
    module: 'employees',
    description: 'View work shifts',
  },
  {
    name: 'work_shifts:write',
    module: 'employees',
    description: 'Create, rename and delete work shifts',
  },
  {
    name: 'attendance:read',
    module: 'attendance',
    description:
      'See attendance, selfies, reports and correction requests in your branches',
  },
  {
    name: 'attendance:write',
    module: 'attendance',
    description:
      'Add and change attendance, start and end breaks, and request corrections for others',
  },
  {
    name: 'attendance:delete',
    module: 'attendance',
    description: 'Delete attendance days',
  },
  {
    name: 'attendance:review',
    module: 'attendance',
    description: 'Approve or reject attendance correction requests',
  },
  {
    name: 'attendance:export',
    module: 'attendance',
    description: 'Download the attendance report',
  },
  {
    name: 'leave:read',
    module: 'leave',
    description:
      'See leave requests and allowances of employees in your branches',
  },
  {
    name: 'leave:write',
    module: 'leave',
    description:
      'Request leave for others, and change or delete waiting requests',
  },
  {
    name: 'leave:review',
    module: 'leave',
    description: 'Approve, reject and cancel leave requests',
  },
  {
    name: 'leave:manage',
    module: 'leave',
    description: 'Manage leave types, grant leave and adjust allowances',
  },
  {
    name: 'holidays:write',
    module: 'holidays',
    description: 'Add, change and delete holidays',
  },
  {
    name: 'events:read',
    module: 'events',
    description: 'See all company events and who is coming',
  },
  {
    name: 'events:write',
    module: 'events',
    description: 'Add, change and delete company events',
  },
  {
    name: 'announcements:read',
    module: 'announcements',
    description: 'See all announcements and who confirmed reading them',
  },
  {
    name: 'announcements:write',
    module: 'announcements',
    description: 'Add, change and delete announcements',
  },
  {
    name: 'assets:read',
    module: 'assets',
    description: 'See company assets, their cost, holder and history',
  },
  {
    name: 'assets:write',
    module: 'assets',
    description:
      'Manage assets and their categories; assign, take back, repair and retire them',
  },
  {
    name: 'payroll:read',
    module: 'payroll',
    description:
      'See payruns, the payslips of employees, and allowances and deductions',
  },
  {
    name: 'payroll:write',
    module: 'payroll',
    description:
      'Run payroll, change draft payslips, delete drafts and email payslips',
  },
  {
    name: 'payroll:approve',
    module: 'payroll',
    description: 'Approve payruns (posts the cost) and reopen them',
  },
  {
    name: 'payroll:pay',
    module: 'payroll',
    description: 'Pay approved payslips and void those payments',
  },
  {
    name: 'payroll:settings',
    module: 'payroll',
    description: 'Manage allowances and deductions and their values',
  },
  {
    name: 'users:read',
    module: 'users',
    description:
      'View every sign-in account in your branches: staff, directors and accounts without an employee profile',
  },
  {
    name: 'users:write',
    module: 'users',
    description:
      'Add and edit accounts without an employee profile, and give several accounts a role at once',
  },
  {
    name: 'users:delete',
    module: 'users',
    description: 'Delete and restore accounts without an employee profile',
  },
  {
    name: 'settings:read',
    module: 'settings',
    description:
      'View company and branch settings, email included (secret values are never shown)',
  },
  {
    name: 'settings:write',
    module: 'settings',
    description:
      'Change company and branch settings, including email delivery and security rules such as required two-step sign-in',
  },
  {
    name: 'policies:read',
    module: 'settings',
    description: 'View policy texts (returns, warranty, privacy, terms…)',
  },
  {
    name: 'policies:write',
    module: 'settings',
    description: 'Write and delete policy texts, shared or per online store',
  },
  {
    name: 'payment_methods:read',
    module: 'settings',
    description:
      'View payment methods with their account numbers and owners (picking one at the till needs no permission)',
  },
  {
    name: 'payment_methods:write',
    module: 'settings',
    description: 'Add, edit, deactivate and delete payment methods',
  },
  {
    name: 'contacts:read',
    module: 'contacts',
    description:
      'View customers and suppliers, their documents, addresses and timeline',
  },
  {
    name: 'contacts:write',
    module: 'contacts',
    description:
      'Add and edit customers and suppliers: notes, ratings, documents, addresses, import',
  },
  {
    name: 'contacts:delete',
    module: 'contacts',
    description: 'Delete and restore customers and suppliers',
  },
  {
    name: 'partners:read',
    module: 'contacts',
    description:
      'View dealers, retailers, B2B buyers, franchises and applications',
  },
  {
    name: 'partners:write',
    module: 'contacts',
    description:
      'Add and edit partners, change their status and tier, approve or reject applications',
  },
  {
    name: 'partners:delete',
    module: 'contacts',
    description: 'Delete partners and applications',
  },
  {
    name: 'categories:read',
    module: 'catalog',
    description: 'View product categories (picking one needs no permission)',
  },
  {
    name: 'categories:write',
    module: 'catalog',
    description: 'Add and edit categories, their images, order and visibility',
  },
  {
    name: 'categories:delete',
    module: 'catalog',
    description: 'Delete categories that hold no products or sub-categories',
  },
  {
    name: 'brands:read',
    module: 'catalog',
    description: 'View brands (picking one needs no permission)',
  },
  {
    name: 'brands:write',
    module: 'catalog',
    description: 'Add and edit brands, their images, order and visibility',
  },
  {
    name: 'brands:delete',
    module: 'catalog',
    description: 'Delete brands that no product uses',
  },
  {
    name: 'attributes:read',
    module: 'catalog',
    description: 'View attributes (colour, storage, RAM…) and their values',
  },
  {
    name: 'attributes:write',
    module: 'catalog',
    description: 'Add and edit attributes and their values',
  },
  {
    name: 'attributes:delete',
    module: 'catalog',
    description: 'Delete attributes that no product uses',
  },
  {
    name: 'products:read',
    module: 'catalog',
    description: 'View products, their variants and prices',
  },
  {
    name: 'products:write',
    module: 'catalog',
    description:
      'Add and edit products and variants, their status and badges (prices need prices:write, showing online needs products:publish)',
  },
  {
    name: 'products:delete',
    module: 'catalog',
    description: 'Delete products',
  },
  {
    name: 'products:publish',
    module: 'catalog',
    description:
      'Show products on the online stores or take them off (also needs products:write)',
  },
  {
    name: 'prices:write',
    module: 'catalog',
    description:
      'Set variant prices and discounts: MRP, retail, dealer, B2B (also needs products:write)',
  },
  {
    name: 'specifications:read',
    module: 'catalog',
    description: 'View specification groups and product specifications',
  },
  {
    name: 'specifications:write',
    module: 'catalog',
    description:
      'Add and edit specification groups and product specifications, scrape them from a web page',
  },
  {
    name: 'specifications:delete',
    module: 'catalog',
    description:
      'Delete specification groups no product uses, and product specification rows',
  },
  {
    name: 'seo:read',
    module: 'catalog',
    description:
      'View meta tags and long descriptions of products, categories and brands',
  },
  {
    name: 'seo:write',
    module: 'catalog',
    description:
      'Edit meta tags and long descriptions, shared or per online store',
  },
  {
    name: 'price_ranges:read',
    module: 'catalog',
    description: 'View the price filter ranges of the online stores',
  },
  {
    name: 'price_ranges:write',
    module: 'catalog',
    description:
      'Add, edit and delete the price filter ranges of the online stores',
  },
  {
    name: 'hero:read',
    module: 'catalog',
    description:
      "View the storefront's hero campaigns, templates, A/B tests and their numbers",
  },
  {
    name: 'hero:write',
    module: 'catalog',
    description:
      'Create, edit and delete hero campaigns, snapshots and templates (drafts only)',
  },
  {
    name: 'hero:publish',
    module: 'catalog',
    description:
      'Publish, schedule and archive hero campaigns, and run A/B tests: what the storefront shows',
  },
  {
    name: 'chat:read',
    module: 'chat',
    description:
      'See the chat inbox (WhatsApp, Messenger, Instagram): conversations, messages, teams, labels and templates',
  },
  {
    name: 'chat:reply',
    module: 'chat',
    description:
      'Take conversations and answer the ones assigned to you: reply, label, set priority, link a contact, close and reopen',
  },
  {
    name: 'chat:manage',
    module: 'chat',
    description:
      'Supervise the inbox: answer and act on any conversation, assign agents and teams, manage teams and labels, sync WhatsApp templates',
  },
  {
    name: 'integrations:read',
    module: 'integrations',
    description:
      'See the integrations hub: which outside services are connected and working',
  },
  {
    name: 'api_clients:manage',
    module: 'integrations',
    description:
      'Make, rotate and revoke API keys for outside systems; a key gets only permissions you hold',
  },
  {
    name: 'webhooks:manage',
    module: 'integrations',
    description:
      'Add, test, pause and resume webhook endpoints, and see and resend their deliveries',
  },
  {
    name: 'care_plans:read',
    module: 'catalog',
    description: 'View care plans',
  },
  {
    name: 'care_plans:write',
    module: 'catalog',
    description: 'Add and edit care plans',
  },
  {
    name: 'care_plans:delete',
    module: 'catalog',
    description: 'Delete care plans',
  },
  {
    name: 'gifts:read',
    module: 'catalog',
    description: 'View the free gifts given with products',
  },
  {
    name: 'gifts:write',
    module: 'catalog',
    description:
      'Set up the free gifts given with products, turn them on or off',
  },
  {
    name: 'gifts:delete',
    module: 'catalog',
    description: 'Delete gift set-ups',
  },
  {
    name: 'barcodes:read',
    module: 'catalog',
    description: 'Print barcode labels for variants',
  },
  {
    name: 'barcodes:write',
    module: 'catalog',
    description:
      'Give variants without a barcode a new EAN-13 barcode, and make serial labels before the goods arrive',
  },
  {
    name: 'barcodes:delete',
    module: 'catalog',
    description: 'Delete serial labels that were never received',
  },
  {
    name: 'inventory:read',
    module: 'inventory',
    description:
      'See stock counts, stock movements and serial numbers with their history',
  },
  {
    name: 'inventory:write',
    module: 'inventory',
    description: "Change a serial unit's MRP",
  },
  {
    name: 'inventory:costs',
    module: 'inventory',
    description: 'See what stock cost (average costs, stock value)',
  },
  {
    name: 'inventory:admin',
    module: 'inventory',
    description: 'Check the stock counts against their history',
  },
  {
    name: 'stock_transfers:read',
    module: 'inventory',
    description: 'View stock transfers between branches',
  },
  {
    name: 'stock_transfers:write',
    module: 'inventory',
    description: 'Create stock transfer drafts',
  },
  {
    name: 'stock_transfers:approve',
    module: 'inventory',
    description: 'Approve stock transfers (moves the stock)',
  },
  {
    name: 'stock_transfers:cancel',
    module: 'inventory',
    description: 'Cancel stock transfer drafts',
  },
  {
    name: 'stock_transfers:delete',
    module: 'inventory',
    description: 'Delete stock transfer drafts',
  },
  {
    name: 'stock_adjustments:read',
    module: 'inventory',
    description:
      'View stock adjustments: damage, loss, found goods, count corrections, opening stock',
  },
  {
    name: 'stock_adjustments:write',
    module: 'inventory',
    description: 'Create stock adjustment drafts',
  },
  {
    name: 'stock_adjustments:approve',
    module: 'inventory',
    description: 'Approve stock adjustments (changes the stock)',
  },
  {
    name: 'stock_adjustments:cancel',
    module: 'inventory',
    description: 'Cancel stock adjustment drafts',
  },
  {
    name: 'stock_adjustments:delete',
    module: 'inventory',
    description: 'Delete stock adjustment drafts',
  },
  {
    name: 'payments:read',
    module: 'accounting',
    description: 'View payments received and sent, and print their vouchers',
  },
  {
    name: 'payments:receive',
    module: 'accounting',
    description:
      'Collect money from customers (paying their dues, oldest first) and record customer advances',
  },
  {
    name: 'payments:send',
    module: 'accounting',
    description:
      'Pay suppliers (their dues, oldest first) and record supplier advances',
  },
  {
    name: 'payments:void',
    module: 'accounting',
    description:
      'Void payments: the money is taken back out and what they paid is due again. Also corrects a payment on an open day',
  },
  {
    name: 'payments:approve_corrections',
    module: 'accounting',
    description:
      "Approve or reject corrections of payments on locked days, other people's only",
  },
  {
    name: 'ledgers:read',
    module: 'accounting',
    description:
      'See customer and supplier ledgers and balances, receivables, payables and money transactions',
  },
  {
    name: 'ledgers:export',
    module: 'accounting',
    description: 'Download customer and supplier ledgers as PDF or Excel',
  },
  {
    name: 'accounting:read',
    module: 'accounting',
    description:
      'See the chart of accounts, account statements and journal entries',
  },
  {
    name: 'accounting:write',
    module: 'accounting',
    description: 'Post and reverse manual journal entries',
  },
  {
    name: 'expenses:read',
    module: 'finance',
    description: 'View expenses and their payments, and print vouchers',
  },
  {
    name: 'expenses:write',
    module: 'finance',
    description:
      'Record and edit expenses (paying a due one later needs payments:send)',
  },
  {
    name: 'expenses:delete',
    module: 'finance',
    description: 'Delete expenses: their money is put back',
  },
  {
    name: 'expense_categories:read',
    module: 'finance',
    description: 'View expense categories',
  },
  {
    name: 'expense_categories:write',
    module: 'finance',
    description: 'Add, edit and close expense categories',
  },
  {
    name: 'expense_categories:delete',
    module: 'finance',
    description: 'Delete expense categories nothing was booked to',
  },
  {
    name: 'incomes:read',
    module: 'finance',
    description: 'View income other than sales',
  },
  {
    name: 'incomes:write',
    module: 'finance',
    description:
      'Record and edit income other than sales (collecting a due one later needs payments:receive)',
  },
  {
    name: 'incomes:delete',
    module: 'finance',
    description: 'Delete income other than sales',
  },
  {
    name: 'income_categories:read',
    module: 'finance',
    description: 'View income categories',
  },
  {
    name: 'income_categories:write',
    module: 'finance',
    description: 'Add, edit and close income categories',
  },
  {
    name: 'income_categories:delete',
    module: 'finance',
    description: 'Delete income categories nothing was booked to',
  },
  {
    name: 'deposits:read',
    module: 'finance',
    description: 'View money directors put into the business',
  },
  {
    name: 'deposits:write',
    module: 'finance',
    description: 'Record and edit director deposits',
  },
  {
    name: 'deposits:delete',
    module: 'finance',
    description: 'Delete director deposits',
  },
  {
    name: 'withdrawals:read',
    module: 'finance',
    description: 'View money directors took out of the business',
  },
  {
    name: 'withdrawals:write',
    module: 'finance',
    description: 'Record and edit director withdrawals',
  },
  {
    name: 'withdrawals:delete',
    module: 'finance',
    description: 'Delete director withdrawals',
  },
  {
    name: 'directors:read',
    module: 'finance',
    description:
      'View directors and their deposits, withdrawals and balances in your branches',
  },
  {
    name: 'directors:write',
    module: 'finance',
    description:
      'Add and edit directors, and choose the branches they invest in',
  },
  {
    name: 'directors:delete',
    module: 'finance',
    description: 'Delete directors whose balance is 0',
  },
  {
    name: 'directors:export',
    module: 'finance',
    description: 'Download director profiles as PDF',
  },
  {
    name: 'cash_transfers:read',
    module: 'finance',
    description: 'View cash transfers from or to your branches',
  },
  {
    name: 'cash_transfers:write',
    module: 'finance',
    description: 'Draft cash transfers to other branches',
  },
  {
    name: 'cash_transfers:approve',
    module: 'finance',
    description: 'Approve cash transfers: the money moves between the branches',
  },
  {
    name: 'cash_transfers:cancel',
    module: 'finance',
    description: 'Cancel draft cash transfers',
  },
  {
    name: 'cash_transfers:delete',
    module: 'finance',
    description: 'Delete draft cash transfers',
  },
  {
    name: 'purchases:read',
    module: 'purchases',
    description: 'View purchases with their costs and payments',
  },
  {
    name: 'purchases:write',
    module: 'purchases',
    description:
      'Record and edit purchases: the goods go into stock (paying a supplier needs payments:send)',
  },
  {
    name: 'purchases:delete',
    module: 'purchases',
    description: 'Delete purchases: the goods come out of stock again',
  },
  {
    name: 'purchases:export',
    module: 'purchases',
    description: 'Download purchase invoices as PDF',
  },
  {
    name: 'purchase_returns:read',
    module: 'purchases',
    description: 'View goods returned to suppliers and their refunds',
  },
  {
    name: 'purchase_returns:write',
    module: 'purchases',
    description:
      'Return goods to suppliers and edit returns (recording a refund needs payments:receive)',
  },
  {
    name: 'purchase_returns:delete',
    module: 'purchases',
    description: 'Delete purchase returns: the goods come back into stock',
  },
  {
    name: 'purchase_returns:export',
    module: 'purchases',
    description: 'Download purchase return invoices as PDF',
  },
  {
    name: 'sales:read',
    module: 'sales',
    description: 'View sales with their items and payments',
  },
  {
    name: 'sales:write',
    module: 'sales',
    description:
      'Sell at the counter, edit sales and change their seller (taking money needs payments:receive, paying for a trade-in payments:send)',
  },
  {
    name: 'sales:delete',
    module: 'sales',
    description: 'Delete sales: the goods come back into stock',
  },
  {
    name: 'sales:export',
    module: 'sales',
    description: 'Print sale invoices and receipts',
  },
  {
    name: 'sale_returns:read',
    module: 'sales',
    description: 'View goods returned by customers and their refunds',
  },
  {
    name: 'sale_returns:write',
    module: 'sales',
    description:
      'Take goods back from customers and edit returns (refunding money needs payments:send)',
  },
  {
    name: 'sale_returns:delete',
    module: 'sales',
    description: 'Delete sale returns: the goods leave stock again',
  },
  {
    name: 'orders:read',
    module: 'orders',
    description: 'View online and phone orders and print them',
  },
  {
    name: 'orders:write',
    module: 'orders',
    description:
      'Change orders before approval (lines, address, delivery charge) and re-check online payments',
  },
  {
    name: 'orders:price',
    module: 'orders',
    description: 'Change the price and discount of order lines before approval',
  },
  {
    name: 'orders:delete',
    module: 'orders',
    description: 'Delete orders no money was received for',
  },
  {
    name: 'orders:status',
    module: 'orders',
    description:
      'Confirm, hold, cancel and move orders on, and set their goods aside in a branch',
  },
  {
    name: 'orders:approve',
    module: 'orders',
    description: 'Approve orders: they become sales (also needs sales:write)',
  },
  {
    name: 'orders:receive',
    module: 'orders',
    description: 'Note money received and refunded for orders before approval',
  },
  {
    name: 'couriers:read',
    module: 'couriers',
    description:
      'View parcels at couriers, track them and check phone numbers for fraud',
  },
  {
    name: 'couriers:write',
    module: 'couriers',
    description: 'Book couriers for sales (also needs sales:read)',
  },
  {
    name: 'couriers:sync',
    module: 'couriers',
    description: 'Fetch the orders made at Pathao',
  },
  {
    name: 'couriers:import',
    module: 'couriers',
    description: "Import Steadfast's order export",
  },
  {
    name: 'delivery:read',
    module: 'delivery',
    description: 'View delivery charges',
  },
  {
    name: 'delivery:write',
    module: 'delivery',
    description: 'Change delivery charges, also per area',
  },
  {
    name: 'telesales:read',
    module: 'telesales',
    description: 'View telesales calls',
  },
  {
    name: 'telesales:write',
    module: 'telesales',
    description: 'Note telesales calls and their results',
  },
  {
    name: 'telesales:delete',
    module: 'telesales',
    description: 'Delete telesales calls',
  },
  {
    name: 'telesale_results:read',
    module: 'telesale_results',
    description: 'View the results a call can have',
  },
  {
    name: 'telesale_results:write',
    module: 'telesale_results',
    description: 'Add and change call results',
  },
  {
    name: 'telesale_results:delete',
    module: 'telesale_results',
    description: 'Delete call results no call uses',
  },
  {
    name: 'order_confirmations:read',
    module: 'orders',
    description:
      'View orders taken by phone or social media, and their options',
  },
  {
    name: 'order_confirmations:write',
    module: 'orders',
    description:
      'Record them (each raises an order), update delivery, and manage the options',
  },
  {
    name: 'order_confirmations:delete',
    module: 'orders',
    description: 'Delete order confirmations and options',
  },
  {
    name: 'online_customers:read',
    module: 'orders',
    description:
      "See an online customer's orders, cart, wishlist, points, reviews and devices offered",
  },
  {
    name: 'pages:read',
    module: 'website',
    description: 'View website pages and their blocks',
  },
  {
    name: 'pages:write',
    module: 'website',
    description: 'Add and change website pages and their blocks',
  },
  {
    name: 'pages:delete',
    module: 'website',
    description: 'Delete website pages and their blocks',
  },
  {
    name: 'sliders:read',
    module: 'website',
    description: 'View website sliders and banners',
  },
  {
    name: 'sliders:write',
    module: 'website',
    description: 'Add and change website sliders and banners',
  },
  {
    name: 'sliders:delete',
    module: 'website',
    description: 'Delete website sliders and banners',
  },
  {
    name: 'popup_dialogs:read',
    module: 'website',
    description: 'View website popups',
  },
  {
    name: 'popup_dialogs:write',
    module: 'website',
    description: 'Add and change website popups',
  },
  {
    name: 'popup_dialogs:delete',
    module: 'website',
    description: 'Delete website popups',
  },
  {
    name: 'reels_videos:read',
    module: 'website',
    description: 'View product reels',
  },
  {
    name: 'reels_videos:write',
    module: 'website',
    description: 'Add and change product reels',
  },
  {
    name: 'reels_videos:delete',
    module: 'website',
    description: 'Delete product reels',
  },
  {
    name: 'reviews:read',
    module: 'website',
    description: 'View product reviews',
  },
  {
    name: 'reviews:write',
    module: 'website',
    description: 'Approve, reply to and add product reviews',
  },
  {
    name: 'reviews:delete',
    module: 'website',
    description: 'Delete product reviews',
  },
  {
    name: 'faq_categories:read',
    module: 'website',
    description: 'View FAQ categories',
  },
  {
    name: 'faq_categories:write',
    module: 'website',
    description: 'Add and change FAQ categories',
  },
  {
    name: 'faq_categories:delete',
    module: 'website',
    description: 'Delete FAQ categories',
  },
  {
    name: 'faqs:read',
    module: 'website',
    description: 'View FAQs',
  },
  {
    name: 'faqs:write',
    module: 'website',
    description: 'Add and change FAQs',
  },
  {
    name: 'faqs:delete',
    module: 'website',
    description: 'Delete FAQs',
  },
  {
    name: 'news:read',
    module: 'website',
    description: 'View news and vlogs',
  },
  {
    name: 'news:write',
    module: 'website',
    description: 'Add and change news and vlogs',
  },
  {
    name: 'news:delete',
    module: 'website',
    description: 'Delete news and vlogs',
  },
  {
    name: 'blog_posts:read',
    module: 'website',
    description: 'View blog posts, happy customers and press coverage',
  },
  {
    name: 'blog_posts:write',
    module: 'website',
    description:
      'Add and change blog posts, happy customers and press coverage',
  },
  {
    name: 'blog_posts:delete',
    module: 'website',
    description: 'Delete blog posts, happy customers and press coverage',
  },
  {
    name: 'blog_categories:read',
    module: 'website',
    description: 'View blog categories',
  },
  {
    name: 'blog_categories:write',
    module: 'website',
    description: 'Add and change blog categories',
  },
  {
    name: 'blog_categories:delete',
    module: 'website',
    description: 'Delete blog categories',
  },
  {
    name: 'blog_tags:read',
    module: 'website',
    description: 'View blog tags',
  },
  {
    name: 'blog_tags:write',
    module: 'website',
    description: 'Add and change blog tags',
  },
  {
    name: 'blog_tags:delete',
    module: 'website',
    description: 'Delete blog tags',
  },
  {
    name: 'our_teams:read',
    module: 'website',
    description: 'View the website team page',
  },
  {
    name: 'our_teams:write',
    module: 'website',
    description: 'Add and change the website team page',
  },
  {
    name: 'our_teams:delete',
    module: 'website',
    description: 'Delete the website team page',
  },
  {
    name: 'outlets:read',
    module: 'website',
    description: 'View outlets on the website',
  },
  {
    name: 'outlets:write',
    module: 'website',
    description: 'Add and change outlets on the website',
  },
  {
    name: 'outlets:delete',
    module: 'website',
    description: 'Delete outlets on the website',
  },
  {
    name: 'careers:read',
    module: 'website',
    description: 'View job openings and applicants',
  },
  {
    name: 'careers:write',
    module: 'website',
    description: 'Add and change job openings and applicants',
  },
  {
    name: 'careers:delete',
    module: 'website',
    description: 'Delete job openings and applicants',
  },
  {
    name: 'contact_messages:read',
    module: 'website',
    description: 'View messages from the website',
  },
  {
    name: 'contact_messages:write',
    module: 'website',
    description: 'Mark read messages from the website',
  },
  {
    name: 'contact_messages:delete',
    module: 'website',
    description: 'Delete messages from the website',
  },
  {
    name: 'coupons:read',
    module: 'promotions',
    description: 'View coupons and who used them',
  },
  {
    name: 'coupons:write',
    module: 'promotions',
    description: 'Create and change coupons',
  },
  {
    name: 'coupons:delete',
    module: 'promotions',
    description: 'Delete coupons nobody used',
  },
  {
    name: 'offers:read',
    module: 'promotions',
    description: 'View offers and their products',
  },
  {
    name: 'offers:write',
    module: 'promotions',
    description: 'Create and change offers; they change selling prices',
  },
  {
    name: 'offers:delete',
    module: 'promotions',
    description: 'Delete offers',
  },
  {
    name: 'elites:read',
    module: 'promotions',
    description: 'View the elite tiers',
  },
  {
    name: 'elites:write',
    module: 'promotions',
    description: 'Create and change elite tiers',
  },
  {
    name: 'elites:delete',
    module: 'promotions',
    description: 'Delete elite tiers',
  },
  {
    name: 'emi_banks:read',
    module: 'promotions',
    description: 'View EMI banks and their charges',
  },
  {
    name: 'emi_banks:write',
    module: 'promotions',
    description: 'Create and change EMI banks',
  },
  {
    name: 'emi_banks:delete',
    module: 'promotions',
    description: 'Delete EMI banks',
  },
  {
    name: 'pre_owned:read',
    module: 'pre_owned',
    description: 'View used devices for sale',
  },
  {
    name: 'pre_owned:write',
    module: 'pre_owned',
    description: 'List used devices for sale, with their price and photos',
  },
  {
    name: 'pre_owned:delete',
    module: 'pre_owned',
    description: 'Take used devices off the list for good',
  },
  {
    name: 'sell_device_requests:read',
    module: 'pre_owned',
    description: 'View devices customers offer us',
  },
  {
    name: 'sell_device_requests:write',
    module: 'pre_owned',
    description: 'Answer them: status and note',
  },
  {
    name: 'sell_device_requests:delete',
    module: 'pre_owned',
    description: 'Delete them',
  },
  {
    name: 'sale_returns:export',
    module: 'sales',
    description: 'Print sale return invoices',
  },
  {
    name: 'warranties:read',
    module: 'after_sales',
    description:
      'View warranty policies, requests and claims, and check a serial number',
  },
  {
    name: 'warranties:write',
    module: 'after_sales',
    description:
      'Add warranty policies, requests and claims and decide on them',
  },
  {
    name: 'warranties:delete',
    module: 'after_sales',
    description: 'Delete warranty policies and requests',
  },
  {
    name: 'product_verifications:read',
    module: 'after_sales',
    description: 'View requests asking whether a product is genuine',
  },
  {
    name: 'product_verifications:write',
    module: 'after_sales',
    description: 'Add product verification requests and decide on them',
  },
  {
    name: 'product_verifications:delete',
    module: 'after_sales',
    description: 'Delete product verification requests',
  },
  {
    name: 'reports:read',
    module: 'reports',
    description:
      'Open reports for any period (each also needs read access to its records, such as sales:read)',
  },
  {
    name: 'reports:export',
    module: 'reports',
    description: 'Download reports as PDF, Excel or CSV',
  },
  {
    name: 'statements:read',
    module: 'reports',
    description:
      "Open today's statements (each also needs read access to its records)",
  },
  {
    name: 'statements:export',
    module: 'reports',
    description: "Download today's statements as PDF, Excel or CSV",
  },
  {
    name: 'dashboard:read',
    module: 'dashboard',
    description:
      'See the dashboard: totals, charts, best-selling products and customers',
  },
  {
    name: 'profit:read',
    module: 'reports',
    description:
      'See profit: the trading result, profit per sale line and the income statement',
  },
  {
    name: 'profit:export',
    module: 'reports',
    description:
      'Download profit reports (with reports:export or statements:export)',
  },
  {
    name: 'closing:read',
    module: 'closing',
    description:
      'See the daily closing and the money each payment method should hold',
  },
  {
    name: 'closing:export',
    module: 'closing',
    description:
      'Print the closing report of a day and download the daily closing',
  },
  {
    name: 'closing:write',
    module: 'closing',
    description: 'Count the money at the end of the day and submit it',
  },
  {
    name: 'closing:approve',
    module: 'closing',
    description:
      'Lock a submitted day: nothing up to that day can be added or changed',
  },
  {
    name: 'closing:reopen',
    module: 'closing',
    description: 'Reopen the last locked day',
  },
  {
    name: 'bank_records:read',
    module: 'closing',
    description: 'View bank deposits, withdrawals and transfers',
  },
  {
    name: 'bank_records:write',
    module: 'closing',
    description: 'Record and change bank deposits, withdrawals and transfers',
  },
  {
    name: 'bank_records:delete',
    module: 'closing',
    description: 'Delete bank records that are not reconciled',
  },
  {
    name: 'bank_records:reconcile',
    module: 'closing',
    description: 'Mark bank records as found on the bank statement, or undo it',
  },
  {
    name: 'email_templates:read',
    module: 'settings',
    description: 'View the emails the app sends and preview them',
  },
  {
    name: 'email_templates:write',
    module: 'settings',
    description:
      'Change the subject and text of the emails the app sends, or reset them to the default',
  },
  {
    name: 'files:read',
    module: 'files',
    description: 'Browse the media library',
  },
  {
    name: 'files:write',
    module: 'files',
    description:
      'Upload to the media library, edit names and alt text, create and move folders',
  },
  {
    name: 'files:delete',
    module: 'files',
    description: 'Delete media files and folders',
  },
  {
    name: 'files:locked',
    module: 'files',
    description:
      'Open locked media folders, and lock or unlock folders (also needs files:read / files:write)',
  },
  {
    name: 'audit_logs:read',
    module: 'audit',
    description:
      'See the audit log: who created, changed or deleted what, and when, in every branch',
  },
  {
    name: 'roles:read',
    module: 'roles',
    description: 'View system roles and permissions',
  },
  {
    name: 'roles:write',
    module: 'roles',
    description: 'Manage roles and assign permissions',
  },
  {
    name: 'branches:read',
    module: 'branches',
    description: 'View branches',
  },
  {
    name: 'branches:write',
    module: 'branches',
    description: 'Create, update and deactivate branches',
  },
  {
    name: 'branches:access_all',
    module: 'branches',
    description:
      'Work in every branch without being assigned to it (cross-branch reports)',
  },
] as const satisfies readonly PermissionDefinition[];

export type Permission = (typeof PERMISSIONS)[number]['name'];

/** Every permission name, for validating lists of them. */
export const PERMISSION_NAMES: readonly Permission[] = PERMISSIONS.map(
  (p) => p.name,
);
