/**
 * The kinds of record the audit log covers. Add one here when a new module
 * starts recording its changes.
 */
export const AuditEntity = {
  Employee: 'Employee',
  Role: 'Role',
  Branch: 'Branch',
  Department: 'Department',
  Designation: 'Designation',
  EmployeeStatus: 'EmployeeStatus',
  WorkShift: 'WorkShift',
  BreakTime: 'BreakTime',
  /**
   * A settings group; label is the group name, e.g. "security", or
   * "GUL-01 settings" for a branch's own (entityId is then the branch).
   */
  Setting: 'Setting',
  /** A policy text; label "return-policy" or "tekzo: return-policy". */
  PolicyText: 'PolicyText',
  PaymentMethod: 'PaymentMethod',
  /** A media library file; label = its name. */
  File: 'File',
  FileFolder: 'FileFolder',
  /** A customer, supplier or used-device seller; label "Name (+8801…)". */
  Contact: 'Contact',
  /** A dealer, retailer, B2B buyer, franchise or application; label "PT-000123 Name". */
  Partner: 'Partner',
  /** A product category; label = its name. */
  Category: 'Category',
  Brand: 'Brand',
  /** An attribute with its values; label = its name. */
  Attribute: 'Attribute',
  /** A product; label = its name. */
  Product: 'Product',
  /** A variant with its prices; label "SKU Product name Variant name". */
  ProductVariant: 'ProductVariant',
  /** A specification group or item; label = its name ("Display / Size"). */
  SpecGroup: 'SpecGroup',
  /** Meta tags of a record; label "PRODUCT Galaxy S24" or "tekzo: …". */
  SeoMeta: 'SeoMeta',
  PriceRange: 'PriceRange',
  SeoConfig: 'SeoConfig',
  HeroCampaign: 'HeroCampaign',
  HeroTemplate: 'HeroTemplate',
  HeroExperiment: 'HeroExperiment',
  /** A key for an outside system; label = its name. */
  ApiClient: 'ApiClient',
  /** Where webhooks are sent; label = its name. */
  WebhookEndpoint: 'WebhookEndpoint',
  /** A care plan; label = its name. */
  CarePlan: 'CarePlan',
  /** A warranty text products share; label = its first words. */
  WarrantyText: 'WarrantyText',
  /** A barcode label layout; label = its name. */
  BarcodeLabelDesign: 'BarcodeLabelDesign',
  /** The gifts of a product; label = the product name. */
  GiftRule: 'GiftRule',
  /** A transfer between branches; label = its number, "ST-000012". */
  StockTransfer: 'StockTransfer',
  /** A stock adjustment; label = its number, "DMG-000003" or "ADJ-000007". */
  StockAdjustment: 'StockAdjustment',
  /** A serial unit (MRP changes, deleted labels); label = the serial number. */
  SerialUnit: 'SerialUnit',
  /** Money from a customer or to a supplier; label = its number, "CLT-000045". */
  Payment: 'Payment',
  PaymentCorrection: 'PaymentCorrection',
  /** A manual journal entry or its reversal; label = its number, "JV-000012". */
  JournalEntry: 'JournalEntry',
  /** An expense, other income, deposit or withdrawal; label = its number, "EXP-000012". */
  MoneyEntry: 'MoneyEntry',
  /** An expense or income category; label = its name. */
  MoneyCategory: 'MoneyCategory',
  /** Money sent between branches; label = its number, "CT-000056". */
  CashTransfer: 'CashTransfer',
  /** Stock bought; label = its number, "PP-000123" or "UP-000004". */
  Purchase: 'Purchase',
  /** Goods sent back to a supplier; label = its number, "PR-000007". */
  PurchaseReturn: 'PurchaseReturn',
  Sale: 'Sale',
  SaleReturn: 'SaleReturn',
  /** An online or phone order; label = its number, "ORD-20261209-000012". */
  Order: 'Order',
  /** Label = the order's number. */
  OrderConfirmation: 'OrderConfirmation',
  OrderConfirmationOption: 'OrderConfirmationOption',
  /** A storefront customer's sign-in account; label = name and email or phone. */
  CustomerAccount: 'CustomerAccount',
  /** Label = the code. */
  Coupon: 'Coupon',
  Offer: 'Offer',
  EliteTier: 'EliteTier',
  EmiBank: 'EmiBank',
  /** Label = product and serial. */
  PreOwned: 'PreOwned',
  /** Label = "SDR-000012". */
  SellRequest: 'SellRequest',
  /** A parcel at a courier; label = "Pathao DS261026FL6F2J". */
  Shipment: 'Shipment',
  /** A delivery area whose charge changed; label = its name. */
  Area: 'Area',
  /** A telesales call; label = name and phone number. */
  Telesale: 'Telesale',
  TelesaleResult: 'TelesaleResult',
  /** Website content. */
  Page: 'Page',
  Slider: 'Slider',
  Popup: 'Popup',
  Reel: 'Reel',
  FaqCategory: 'FaqCategory',
  Faq: 'Faq',
  NewsPost: 'NewsPost',
  BlogCategory: 'BlogCategory',
  BlogTag: 'BlogTag',
  BlogPost: 'BlogPost',
  TeamMember: 'TeamMember',
  Outlet: 'Outlet',
  Career: 'Career',
  JobApplicant: 'JobApplicant',
  HappyCustomer: 'HappyCustomer',
  PressArticle: 'PressArticle',
  Vlog: 'Vlog',
  /** Label = product and customer. */
  Review: 'Review',
  ContactMessage: 'ContactMessage',
  WarrantyPolicy: 'WarrantyPolicy',
  WarrantyRequest: 'WarrantyRequest',
  WarrantyClaim: 'WarrantyClaim',
  ProductVerification: 'ProductVerification',
  /** A branch's day; label "2026-12-08 GUL-01". */
  DayClosing: 'DayClosing',
  BankRecord: 'BankRecord',
  /** An employee's day; label "EMP-0004 Farhana Akter 2026-12-08". */
  Attendance: 'Attendance',
  AttendanceCorrection: 'AttendanceCorrection',
  /** Label = both employees and the day. */
  ShiftSwap: 'ShiftSwap',
  AttendanceMark: 'AttendanceMark',
  LeaveType: 'LeaveType',
  LeaveAllowance: 'LeaveAllowance',
  LeaveRequest: 'LeaveRequest',
  Holiday: 'Holiday',
  CompanyEvent: 'CompanyEvent',
  Announcement: 'Announcement',
  AssetCategory: 'AssetCategory',
  Asset: 'Asset',
  PayComponent: 'PayComponent',
  Payrun: 'Payrun',
  /** Label "EMP-0004 Farhana Akter 2026-11-30". */
  Payslip: 'Payslip',
  SalaryPayment: 'SalaryPayment',
  /** An administrator's version of an email; label = the template key. */
  EmailTemplate: 'EmailTemplate',
  /** A sign-in account: sign-ins, sign-outs, passwords, passkeys. */
  User: 'User',
  /** An HTTP request that was refused (ACCESS_DENIED); label "METHOD /path". */
  Request: 'Request',
} as const;

export type AuditEntityType = (typeof AuditEntity)[keyof typeof AuditEntity];

export const AUDIT_ENTITY_TYPES = Object.values(AuditEntity);
