import {
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { FileKind, FilePurpose } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { type ValidationError, validate } from 'class-validator';
import ExcelJS from 'exceljs';
import { hasPermission } from '../../../common/authorization/can-grant.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  ExcelImportService,
  type ImportFailure,
  type ImportSchema,
} from '../../../infrastructure/documents/excel-import.service.js';
import { MIME_TYPES } from '../../documents/document-kind.js';
import { FilesService } from '../../files/files.service.js';
import { CreateProductDto } from '../dto/product.dto.js';
import type { ProductImportResultDto } from '../dto/product-import.dto.js';
import { ProductsService } from '../services/products.service.js';
import {
  CategoryFinder,
  type ProductGroup,
  PRODUCT_IMPORT,
  conflictingDetails,
  failureOf,
  groupRows,
  headingOf,
} from './product-import-sheet.js';

const FAILURES_SHOWN = 100;
const LIST_ROWS = 2_000;

/** Attributes by lower-case name, with their values by lower-case value. */
type AttributeIndex = Map<
  string,
  { id: string; name: string; values: Map<string, string> }
>;

interface Lookups {
  categories: CategoryFinder;
  brands: Map<string, string>;
  attributes: AttributeIndex;
}

/**
 * Products from a spreadsheet: one row per variant, rows with the same
 * Product Name make one product. Category, brand and options are written
 * by name. Each product is saved through ProductsService.create, so it
 * meets every rule of the Add product screen; a product with any bad row
 * is left out whole and its rows come back as a spreadsheet to fix.
 */
@Injectable()
export class ProductsImportService {
  private readonly logger = new Logger(ProductsImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly importer: ExcelImportService,
    private readonly files: FilesService,
    private readonly products: ProductsService,
  ) {}

  /**
   * The sheet to fill, with example rows, a how-to sheet, and the
   * categories, brands and options on file to copy names from.
   */
  async template(): Promise<Buffer> {
    const [categories, brands, attributes] = await Promise.all([
      this.categoryFinder(),
      this.prisma.brand.findMany({
        select: { name: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.attribute.findMany({
        select: {
          name: true,
          values: { select: { value: true }, orderBy: { sortOrder: 'asc' } },
        },
        orderBy: { name: 'asc' },
      }),
    ]);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Products', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    sheet.columns = PRODUCT_IMPORT.columns.map((c) => ({
      header: c.required ? `${c.heading} *` : c.heading,
      key: c.key,
      width: Math.max(c.heading.length + 6, 14),
    }));
    sheet.getColumn('name').width = 32;
    sheet.getColumn('category').width = 24;
    sheet.getColumn('options').width = 36;
    sheet.getColumn('shortDescription').width = 30;
    const heading = sheet.getRow(1);
    heading.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    heading.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1F4E78' },
    };

    const examples = [
      {
        name: 'Samsung Galaxy S24',
        category: 'Smartphones',
        brand: 'Samsung',
        code: 'SGS24',
        tracking: 'Serial',
        status: 'Active',
        warrantyDays: 365,
        isOnline: 'no',
        posOnly: 'no',
        shortDescription: 'Flagship phone',
        tags: 'smartphone, 5g',
        sku: 'SGS24-8-256-BLK',
        barcode: null,
        options: 'RAM: 8GB, Storage: 256GB, Color: Black',
        maxRetailPrice: 99999,
        retailPrice: 95999,
        dealerPrice: null,
        b2bPrice: null,
        discountPercent: null,
        discountFixed: null,
        isPreorder: 'no',
      },
      {
        name: 'Samsung Galaxy S24',
        sku: 'SGS24-8-512-GRY',
        options: 'RAM: 8GB, Storage: 512GB, Color: Gray',
        maxRetailPrice: 114999,
      },
      {
        name: 'Anker 20W USB-C Charger',
        category: 'Chargers',
        brand: 'Anker',
        tracking: 'None',
        warrantyDays: 180,
        sku: 'ANK-20W-WHT',
        barcode: '8801234567897',
        maxRetailPrice: '1450.00',
      },
    ];
    for (const example of examples) {
      sheet.addRow(example).font = {
        italic: true,
        color: { argb: 'FF808080' },
      };
    }

    // Lists to pick from; typing something else only warns, so a name
    // can still be written as a path or slug.
    const listSheet = (name: string, header: string, rows: string[]) => {
      const list = workbook.addWorksheet(name);
      list.columns = [{ header, width: 48 }];
      list.getRow(1).font = { bold: true };
      for (const value of rows.slice(0, LIST_ROWS)) list.addRow([value]);
      return `'${name}'!$A$2:$A$${Math.max(rows.length, 1) + 1}`;
    };
    const categoryRange = listSheet(
      'Categories',
      'Category (write it as shown)',
      categories.paths,
    );
    const brandRange = listSheet(
      'Brands',
      'Brand',
      brands.map((b) => b.name),
    );
    const optionSheet = workbook.addWorksheet('Options');
    optionSheet.columns = [
      { header: 'Attribute', width: 20 },
      { header: 'Values', width: 90 },
    ];
    optionSheet.getRow(1).font = { bold: true };
    for (const attribute of attributes) {
      optionSheet.addRow([
        attribute.name,
        attribute.values.map((v) => v.value).join(', '),
      ]);
    }

    const pick = (key: string, formula: string, warn = false) => {
      const letter = sheet.getColumn(key).letter;
      for (let r = 2; r <= PRODUCT_IMPORT.maxRows! + 1; r++) {
        sheet.getCell(`${letter}${r}`).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [formula],
          showErrorMessage: true,
          errorStyle: warn ? 'warning' : 'stop',
        };
      }
    };
    if (categories.paths.length > 0) pick('category', categoryRange, true);
    if (brands.length > 0) pick('brand', brandRange, true);
    pick('tracking', '"Serial,None"');
    pick('status', '"Active,Inactive,Pending"');
    for (const key of ['isOnline', 'posOnly', 'isPreorder'])
      pick(key, '"yes,no"');

    const help = workbook.addWorksheet('How to fill');
    help.columns = [{ width: 24 }, { width: 100 }];
    const lines: [string, string][] = [
      [
        '',
        'Fill the Products sheet and upload it. Delete the grey example rows first.',
      ],
      [
        'One row per variant',
        'Rows with the same Product Name are one product. A product without options (a charger) is one row.',
      ],
      [
        'Product details',
        'Category, Brand, Product Code, Tracking, Status, Warranty, Online, POS Only, Short Description and Tags are read from the first row of a product; the other rows may leave them empty.',
      ],
      ['Required', 'Product Name, Category, SKU and MRP (columns marked *).'],
      [
        'Category',
        'As on the Categories sheet. A name used by one category is enough; "Parent > Child" picks one of several with the same name.',
      ],
      ['Brand', 'As on the Brands sheet, or empty.'],
      [
        'Options',
        'What the variant is, as "Attribute: Value" pairs: "RAM: 8GB, Storage: 256GB, Color: Black". The attributes and values must already exist (Options sheet); every variant of a product names the same attributes.',
      ],
      [
        'Tracking',
        'Serial when every unit has a serial number or IMEI; None (the default) otherwise.',
      ],
      ['Status', 'Active (default), Inactive or Pending.'],
      [
        'Online / POS Only / Pre-order',
        'yes or no; empty means no. Online needs the permission to publish products.',
      ],
      [
        'Prices',
        'Amounts like 99999 or 1450.50. Retail, dealer and B2B prices may not be above the MRP. Discount % wins over Discount Amount.',
      ],
      [
        'SKU and Barcode',
        'Each must be new: a SKU already on file refuses that product.',
      ],
      [
        'After the upload',
        'Good products are saved. Products with a mistake are not saved at all; download the failure report, fix the red cells and upload that file again.',
      ],
      [
        'Images',
        'Add the thumbnail and gallery on each product page after the import.',
      ],
    ];
    for (const [label, text] of lines) {
      const added = help.addRow([label, text]);
      added.getCell(1).font = { bold: true };
      added.getCell(2).alignment = { wrapText: true, vertical: 'top' };
      added.getCell(1).alignment = { vertical: 'top' };
    }

    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  async import(
    actor: AuthenticatedUser,
    file: FileToUpload,
  ): Promise<ProductImportResultDto> {
    if (!hasPermission(actor, 'prices:write')) {
      throw new ForbiddenException(
        'Importing products sets their prices, which needs prices:write.',
      );
    }
    const read = await this.importer.read(file.buffer, PRODUCT_IMPORT);
    const grouped = groupRows(read.rows, read.failures);
    const failures: ImportFailure[] = grouped.failures;
    const lookups = await this.lookups();

    let imported = 0;
    let variants = 0;
    const created: { id: string; name: string; variants: number }[] = [];
    for (const group of grouped.groups) {
      const built = await this.build(group, lookups);
      if ('failures' in built) {
        failures.push(...built.failures);
        continue;
      }
      try {
        const product = await this.products.create(actor, built.dto);
        imported += 1;
        variants += group.rows.length;
        created.push({
          id: product.id,
          name: product.name,
          variants: group.rows.length,
        });
      } catch (error) {
        const message = errorMessage(error);
        if (!(error instanceof HttpException)) {
          this.logger.error(
            `Import of "${group.name}" failed`,
            error instanceof Error ? error.stack : String(error),
          );
        }
        failures.push(...wholeGroup(group, message));
      }
    }

    failures.sort((a, b) => a.row - b.row);
    let failureReportUrl: string | null = null;
    if (failures.length > 0) {
      const report = await this.files.storeGenerated({
        purpose: FilePurpose.EXPORT,
        buffer: await this.importer.failureReport(
          failures,
          PRODUCT_IMPORT as ImportSchema<unknown>,
        ),
        kind: FileKind.SPREADSHEET,
        mimeType: MIME_TYPES.xlsx,
        originalName: 'products-import-failures.xlsx',
        uploadedById: actor.id,
      });
      failureReportUrl = await this.files.url(report);
    }
    return {
      total: read.total,
      imported,
      variants,
      products: created.slice(0, FAILURES_SHOWN),
      failedCount: failures.length,
      failures: failures
        .slice(0, FAILURES_SHOWN)
        .map(({ row, errors }) => ({ row, errors })),
      failureReportUrl,
    };
  }

  /** The product as the Add product screen would send it, or why not. */
  private async build(
    group: ProductGroup,
    lookups: Lookups,
  ): Promise<{ dto: CreateProductDto } | { failures: ImportFailure[] }> {
    const first = group.rows[0]!.data;
    const problems = new Map<number, ImportFailure['errors']>();
    const add = (row: number, column: string | null, message: string) =>
      problems.set(row, [...(problems.get(row) ?? []), { column, message }]);

    for (const p of conflictingDetails(group)) add(p.row, p.column, p.message);

    const firstRow = group.rows[0]!.row;
    const category = first.category
      ? lookups.categories.find(first.category)
      : 'Required on the first row of a product';
    if (typeof category === 'string') add(firstRow, 'Category', category);
    let brandId: string | null = null;
    if (first.brand) {
      brandId = lookups.brands.get(first.brand.toLowerCase()) ?? null;
      if (!brandId)
        add(
          firstRow,
          'Brand',
          `No brand "${first.brand}" (see the Brands sheet of the template)`,
        );
    }

    const variantValues = group.rows.map(({ row, data }) =>
      data.options.map((option) => {
        const attribute = lookups.attributes.get(
          option.attribute.toLowerCase(),
        );
        if (!attribute) {
          add(row, 'Options', `No attribute "${option.attribute}"`);
          return null;
        }
        const id = attribute.values.get(option.value.toLowerCase());
        if (!id)
          add(
            row,
            'Options',
            `${attribute.name} has no value "${option.value}"; add it under Attributes first`,
          );
        return id ?? null;
      }),
    );

    if (problems.size > 0) {
      return {
        failures: group.rows.map((entry) =>
          failureOf(
            entry,
            problems.get(entry.row) ?? [
              {
                column: null,
                message: `Not imported: another row of this product has errors (row ${[...problems.keys()][0]})`,
              },
            ],
          ),
        ),
      };
    }

    const plain = {
      name: first.name,
      code: first.code,
      categoryId: (category as { id: string }).id,
      brandId,
      tracking: first.tracking ?? undefined,
      status: first.status ?? undefined,
      warrantyDays: first.warrantyDays,
      isOnline: first.isOnline ?? undefined,
      posOnly: first.posOnly ?? undefined,
      shortDescription: first.shortDescription,
      tags: first.tags ?? undefined,
      variants: group.rows.map(({ data }, index) => ({
        sku: data.sku,
        barcode: data.barcode,
        attributeValueIds: variantValues[index] as string[],
        maxRetailPrice: data.maxRetailPrice,
        retailPrice: data.retailPrice,
        dealerPrice: data.dealerPrice,
        b2bPrice: data.b2bPrice,
        discountPercent: data.discountPercent,
        discountFixed: data.discountFixed,
        isPreorder: data.isPreorder ?? undefined,
      })),
    };
    const dto = plainToInstance(CreateProductDto, plain);
    const errors = await validate(dto, { whitelist: true });
    if (errors.length > 0) {
      return { failures: wholeGroup(group, validationText(errors)) };
    }
    return { dto };
  }

  private async lookups(): Promise<Lookups> {
    const [categories, brands, attributes] = await Promise.all([
      this.categoryFinder(),
      this.prisma.brand.findMany({
        select: { id: true, name: true, slug: true },
      }),
      this.prisma.attribute.findMany({
        select: {
          id: true,
          name: true,
          values: { select: { id: true, value: true } },
        },
      }),
    ]);
    const brandIndex = new Map<string, string>();
    for (const b of brands) {
      brandIndex.set(b.slug.toLowerCase(), b.id);
      brandIndex.set(b.name.toLowerCase(), b.id);
    }
    return {
      categories,
      brands: brandIndex,
      attributes: new Map(
        attributes.map((a) => [
          a.name.toLowerCase(),
          {
            id: a.id,
            name: a.name,
            values: new Map(a.values.map((v) => [v.value.toLowerCase(), v.id])),
          },
        ]),
      ),
    };
  }

  private async categoryFinder(): Promise<CategoryFinder> {
    return new CategoryFinder(
      await this.prisma.category.findMany({
        select: { id: true, name: true, slug: true, parentId: true },
      }),
    );
  }
}

function wholeGroup(group: ProductGroup, message: string): ImportFailure[] {
  return group.rows.map((entry) =>
    failureOf(entry, [{ column: null, message }]),
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'string') return body;
    const message = (body as { message?: unknown }).message;
    if (Array.isArray(message)) return message.join('; ');
    if (typeof message === 'string') return message;
    return error.message;
  }
  return 'Could not be saved; try again or add it by hand';
}

/** class-validator errors as one line; variants named by their SKU column. */
function validationText(errors: ValidationError[], path = ''): string {
  const parts: string[] = [];
  for (const error of errors) {
    const at = path ? `${path}.${error.property}` : error.property;
    for (const text of Object.values(error.constraints ?? {}))
      parts.push(`${readable(at)}: ${text}`);
    if (error.children?.length) parts.push(validationText(error.children, at));
  }
  return parts.filter(Boolean).join('; ');
}

function readable(path: string): string {
  const variant = /^variants\.(\d+)\.?(.*)$/.exec(path);
  if (variant)
    return `Variant ${Number(variant[1]) + 1}${variant[2] ? ` ${headingOf(variant[2])}` : ''}`;
  return headingOf(path);
}
