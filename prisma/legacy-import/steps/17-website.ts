import { randomUUID } from 'node:crypto';
import {
  CourierProvider,
  OrderConfirmationOptionType,
  OrderPaymentMethod,
  OrderPaymentState,
  OrderSource,
  OrderStatus,
  ShipmentEventSource,
  ShipmentState,
  SliderPlacement,
  Weekday,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { normalizePhone } from '../../../src/common/validation/phone.js';
import {
  freeSlug,
  slugify,
} from '../../../src/modules/catalog/catalog-text.js';
import { readBlocks } from '../../../src/modules/cms/page-blocks.js';
import { stateOf } from '../../../src/modules/couriers/courier.js';
import { formatDocumentNumber } from '../../../src/modules/document-sequences/document-types.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';
import { areaIdOf } from '../lib/areas.js';
import { raiseSequence } from '../lib/sequences.js';
import { cutoverDate } from './10-opening.js';

type Row = Record<string, any>;

/** Laravel slider banner_feature → placement; status 11 is a banner. */
const PLACEMENT: Record<string, SliderPlacement> = {
  flash_sell: SliderPlacement.FLASH_SALE,
  coming_soon: SliderPlacement.COMING_SOON,
  new_feature: SliderPlacement.NEW_FEATURE,
  home_large_banner: SliderPlacement.HOME_LARGE,
  four_card: SliderPlacement.FOUR_CARD,
  three_card: SliderPlacement.THREE_CARD,
};

const OPTION_TYPE: Record<string, OrderConfirmationOptionType> = {
  advance_media: OrderConfirmationOptionType.ADVANCE_MEDIA,
  delivery_status: OrderConfirmationOptionType.DELIVERY_STATUS,
  delivery_by: OrderConfirmationOptionType.DELIVERY_BY,
};

/** A confirmation's delivery status → its order's status. */
const DELIVERY_TO_ORDER: Record<string, OrderStatus> = {
  pending: OrderStatus.CONFIRMED,
  'on way': OrderStatus.ON_THE_WAY,
  delivered: OrderStatus.COMPLETE,
  returned: OrderStatus.RETURNED,
  refund: OrderStatus.RETURNED,
  cancelled: OrderStatus.CANCELLED,
};

/** Contact form messages younger than this come along; the rest is spam. */
const MESSAGE_DAYS = 90;

const json = (v: unknown): unknown => {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
const phone = (v: unknown, max = 20) =>
  normalizePhone(String(v ?? '')) ?? text(v, max) ?? '-';
const hhmm = (v: unknown, fallback: string) =>
  /^\d{1,2}:\d{2}/.exec(String(v ?? ''))?.[0].padStart(5, '0') ?? fallback;

/**
 * Website content (pages with their builder blocks, sliders, the popup,
 * FAQs with both languages in one row, news, the blog, outlets, careers,
 * contact form messages of the last 90 days: the older ones are spam),
 * telesales, order confirmations (one without an order gets an order of
 * its own, as the app makes them) and courier parcels with their webhook
 * history. Pictures come with the media step. Laravel's `shippings` all
 * charge 120 per district, the delivery settings' default, so there is
 * nothing to bring.
 */
export const websiteStep: ImportStep = {
  name: 'website',
  description:
    'pages, sliders, FAQs, news, blog, outlets, careers, messages, telesales, order confirmations, shipments',
  async run(ctx) {
    await pages(ctx);
    await sliders(ctx);
    await popups(ctx);
    await faqs(ctx);
    await news(ctx);
    await blog(ctx);
    await outlets(ctx);
    await careers(ctx);
    await messages(ctx);
    await telesales(ctx);
    await confirmations(ctx);
    await shipments(ctx);
  },
};

async function pages({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('pages');
  const branches = await ids.of('tenants');
  const blocks = await legacy.rows<Row>(
    'SELECT * FROM page_blocks WHERE deleted_at IS NULL ORDER BY position, id',
  );
  for (const p of await legacy.rows<Row>(
    'SELECT * FROM pages WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(p.id))) continue;
    const storefrontId = branches.get(String(p.tenant_id));
    if (!storefrontId) {
      report.problem('Page of no online store: skipped', `#${p.id} ${p.slug}`);
      continue;
    }
    const tree = (parent: number | null): unknown[] =>
      blocks
        .filter((b) => b.page_id === p.id && (b.parent_id ?? null) === parent)
        .map((b) => ({
          id: `b${b.id}`,
          type: b.type,
          props: json(b.props) ?? {},
          isActive: b.is_active === 1,
          children: tree(b.id),
        }));
    let pageBlocks: unknown = [];
    try {
      pageBlocks = readBlocks(tree(null));
    } catch (err) {
      report.problem(
        'Page blocks the builder refuses: left out, to rebuild by hand',
        `${p.slug}: ${(err as Error).message}`,
      );
    }
    const row = await prisma.page.create({
      data: {
        storefrontId,
        title: text(p.title, 255) ?? p.slug,
        slug: text(p.slug, 255) ?? `page-${p.id}`,
        description: text(p.description),
        tags: (text(p.tags) ?? '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        blocks: pageBlocks as Prisma.InputJsonValue,
        createdAt: date(p.created_at) ?? undefined,
      },
    });
    await ids.set('pages', p.id, row.id);
    report.count('pages');
  }
}

async function sliders({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('sliders');
  const branches = await ids.of('tenants');
  for (const s of await legacy.rows<Row>(
    'SELECT * FROM sliders WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(s.id))) continue;
    const placement =
      PLACEMENT[String(s.banner_feature)] ??
      (String(s.status) === '11'
        ? SliderPlacement.BANNER
        : SliderPlacement.SLIDE);
    const row = await prisma.slider.create({
      data: {
        storefrontId: s.tenant_id
          ? (branches.get(String(s.tenant_id)) ?? null)
          : null,
        placement,
        heading: text(s.heading, 255),
        text: text(s.paragraph, 255),
        shortText: text(s.short_para, 255),
        url: text(s.url, 1000),
        sortOrder: Number(s.numbering ?? 0) || 0,
        isActive: s.is_active === 1 && String(s.status) !== '0',
        createdAt: date(s.created_at) ?? undefined,
      },
    });
    await ids.set('sliders', s.id, row.id);
    report.count('sliders');
  }
}

async function popups({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('popup_dialogs');
  let active = false;
  for (const p of await legacy.rows<Row>(
    'SELECT * FROM popup_dialogs ORDER BY id DESC',
  )) {
    if (done.has(String(p.id))) continue;
    // At most one is active: the newest.
    const isActive: boolean = String(p.status) === '1' && !active;
    active ||= isActive;
    const row = await prisma.popup.create({
      data: {
        name: text(p.name, 255) ?? 'Popup',
        url: text(p.url, 2048),
        isActive,
        createdAt: date(p.created_at) ?? undefined,
      },
    });
    await ids.set('popup_dialogs', p.id, row.id);
    report.count('popups');
  }
}

/** Laravel keeps each language as its own row, paired by group_id. */
async function faqs({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('faqs');
  const branches = await ids.of('tenants');
  const groups = new Map<string, Row[]>();
  for (const f of await legacy.rows<Row>('SELECT * FROM faqs ORDER BY id')) {
    const key = f.group_id ? `g${f.group_id}` : `f${f.id}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  for (const rows of groups.values()) {
    if (rows.some((r) => done.has(String(r.id)))) continue;
    const en = rows.find((r) => r.lang !== 'bn') ?? rows[0]!;
    const bn = rows.find((r) => r.lang === 'bn' && r !== en);
    const row = await prisma.faq.create({
      data: {
        storefrontId: en.tenant_id
          ? (branches.get(String(en.tenant_id)) ?? null)
          : null,
        question: text(en.question) ?? '-',
        answer: text(en.answer) ?? '',
        questionBn: bn ? text(bn.question) : null,
        answerBn: bn ? text(bn.answer) : null,
        sortOrder: Number(en.order ?? 0),
        isActive: String(en.status) === '1',
        createdAt: date(en.created_at) ?? undefined,
      },
    });
    await ids.setMany(
      'faqs',
      rows.map((r) => [r.id, row.id]),
    );
    report.count('FAQs');
  }
}

async function news({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('news');
  const branches = await ids.of('tenants');
  const taken = new Set(
    (await prisma.newsPost.findMany({ select: { slug: true } })).map(
      (n) => n.slug,
    ),
  );
  for (const n of await legacy.rows<Row>(
    'SELECT * FROM news WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(n.id))) continue;
    const slug = freeSlug(
      text(n.slug, 240) ?? slugify(text(n.heading) ?? `news-${n.id}`),
      taken,
    );
    taken.add(slug);
    const row = await prisma.newsPost.create({
      data: {
        storefrontId: n.tenant_id
          ? (branches.get(String(n.tenant_id)) ?? null)
          : null,
        heading: text(n.heading, 255) ?? '-',
        name: text(n.name, 255),
        slug,
        description: text(n.description),
        isActive: String(n.status) === '1',
        createdAt: date(n.created_at) ?? undefined,
      },
    });
    await ids.set('news', n.id, row.id);
    report.count('news posts');
  }
}

async function blog({ prisma, legacy, ids, report }: ImportContext) {
  const doneCats = await ids.of('blog_categories');
  for (const c of await legacy.rows<Row>(
    'SELECT * FROM blog_categories ORDER BY id',
  )) {
    if (doneCats.has(String(c.id))) continue;
    const row = await prisma.blogCategory.create({
      data: {
        name: text(c.name, 255) ?? '-',
        slug: text(c.slug, 255) ?? `category-${c.id}`,
        icon: text(c.icon, 255),
        color: text(c.color, 255),
        description: text(c.description),
        isActive: String(c.status) === '1',
        createdAt: date(c.created_at) ?? undefined,
      },
    });
    await ids.set('blog_categories', c.id, row.id);
    report.count('blog categories');
  }
  const done = await ids.of('blog_posts');
  const cats = await ids.of('blog_categories');
  const users = await ids.of('users');
  for (const p of await legacy.rows<Row>(
    'SELECT * FROM blog_posts WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(p.id))) continue;
    const categoryId = cats.get(String(p.category_id));
    if (!categoryId) {
      report.problem('Blog post of no category: skipped', `#${p.id}`);
      continue;
    }
    const row = await prisma.blogPost.create({
      data: {
        categoryId,
        authorId: p.author_id ? (users.get(String(p.author_id)) ?? null) : null,
        title: text(p.title, 255) ?? '-',
        slug: text(p.slug, 255) ?? `post-${p.id}`,
        excerpt: text(p.excerpt, 500),
        content: text(p.content) ?? '',
        readingTime: p.reading_time ? Number(p.reading_time) : null,
        isFeatured: p.is_featured === 1,
        isTrending: p.is_trending === 1,
        isPopular: p.is_popular === 1,
        pinnedPosition:
          p.is_pinned === 1
            ? Math.max(1, Number(p.pinned_position ?? 1))
            : null,
        isPublished: p.is_published === 1,
        publishedAt: date(p.published_at),
        metaTitle: text(p.meta_title, 191),
        metaDescription: text(p.meta_description, 255),
        metaKeywords: text(p.meta_keywords, 191),
        views: Number(p.views ?? 0),
        createdAt: date(p.created_at) ?? undefined,
      },
    });
    await ids.set('blog_posts', p.id, row.id);
    report.count('blog posts');
  }
}

async function outlets({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('outlets');
  const districts = new Set(
    (await prisma.district.findMany({ select: { id: true } })).map((d) => d.id),
  );
  const areas = new Set(
    (await prisma.area.findMany({ select: { id: true } })).map((a) => a.id),
  );
  for (const o of await legacy.rows<Row>('SELECT * FROM outlets ORDER BY id')) {
    if (done.has(String(o.id))) continue;
    const day = String(o.close_day ?? '').toUpperCase();
    const row = await prisma.outlet.create({
      data: {
        name: text(o.name, 255) ?? '-',
        slug: text(o.slug, 255) ?? `outlet-${o.id}`,
        description: text(o.description),
        phone: o.phone ? phone(o.phone) : null,
        email: text(o.email, 255),
        address: text(o.address, 500),
        districtId: districts.has(Number(o.new_district_id))
          ? Number(o.new_district_id)
          : null,
        areaId: areas.has(areaIdOf(o.area_id) ?? 0)
          ? areaIdOf(o.area_id)
          : null,
        googleMapUrl: text(o.google_map_url, 1000),
        opensAt: hhmm(o.opens, '10:00'),
        closesAt: hhmm(o.closes, '22:00'),
        closedOn: day in Weekday ? (day as Weekday) : null,
        isActive: Number(o.status) === 1,
        createdAt: date(o.created_at) ?? undefined,
      },
    });
    await ids.set('outlets', o.id, row.id);
    report.count('outlets');
  }
}

async function careers({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('careers');
  for (const c of await legacy.rows<Row>(
    // Deleted openings that have applications come too, closed.
    `SELECT * FROM careers c WHERE c.deleted_at IS NULL OR EXISTS (
       SELECT 1 FROM career_applies a WHERE a.career_id = c.id AND a.deleted_at IS NULL)
     ORDER BY id`,
  )) {
    if (done.has(String(c.id))) continue;
    const row = await prisma.career.create({
      data: {
        heading: text(c.heading, 255) ?? '-',
        slug: text(c.slug, 255) ?? `career-${c.id}`,
        vacancies: Math.max(1, Number(c.vacancies ?? 1)),
        type: text(c.type, 100) ?? 'full_time',
        salary: text(c.salary, 100),
        qualification: text(c.qualification),
        description: text(c.description),
        benefits: text(c.benefits),
        keywords: text(c.keywords, 255),
        deadline: date(c.deadline),
        isActive: !c.deleted_at && String(c.status) === '1',
        createdAt: date(c.created_at) ?? undefined,
      },
    });
    await ids.set('careers', c.id, row.id);
    report.count('careers');
  }
}

/** Contact form: the last 90 days, marked read. */
async function messages({ prisma, legacy, report }: ImportContext) {
  if ((await prisma.contactMessage.count()) > 0) return;
  const since = new Date(cutoverDate().getTime() - MESSAGE_DAYS * 86_400_000);
  const rows = await legacy.rows<Row>(
    'SELECT * FROM contact_us WHERE deleted_at IS NULL AND created_at >= ? ORDER BY id',
    [since],
  );
  const now = new Date();
  await prisma.contactMessage.createMany({
    data: rows.map((m) => ({
      name: text(m.name, 100) ?? '-',
      email: text(m.email, 100) ?? '-',
      subject: text(m.subject, 190) ?? '-',
      message: text(m.message) ?? '',
      readAt: now,
      createdAt: date(m.created_at) ?? undefined,
    })),
  });
  report.count('contact messages (last 90 days)', rows.length);
  const [old] = await legacy.rows<{ n: number }>(
    'SELECT COUNT(*) n FROM contact_us WHERE created_at < ?',
    [since],
  );
  report.problem(
    'Contact form messages older than 90 days (almost all spam): not imported',
    `${old?.n ?? 0} rows`,
  );
}

async function telesales({ prisma, legacy, ids, report }: ImportContext) {
  const doneResults = await ids.of('telesale_results');
  for (const r of await legacy.rows<Row>(
    'SELECT * FROM telesale_results ORDER BY id',
  )) {
    if (doneResults.has(String(r.id))) continue;
    const name = text(r.name, 100) ?? `Result ${r.id}`;
    const row = await prisma.telesaleResult.upsert({
      where: { name },
      create: {
        name,
        color: text(r.color, 20),
        sortOrder: Number(r.sort_order ?? 0),
        isActive: Number(r.status) === 1,
      },
      update: {},
    });
    await ids.set('telesale_results', r.id, row.id);
  }
  const done = await ids.of('telesales');
  const results = await ids.of('telesale_results');
  const contacts = await ids.of('contacts');
  const products = await ids.of('products');
  const users = await ids.of('users');
  const data = [];
  const pairs: [number, string][] = [];
  for (const t of await legacy.rows<Row>(
    'SELECT * FROM telesales ORDER BY id',
  )) {
    if (done.has(String(t.id))) continue;
    const id = randomUUID();
    data.push({
      id,
      date: date(t.date) ?? date(t.created_at)!,
      contactId: t.contact_id
        ? (contacts.get(String(t.contact_id)) ?? null)
        : null,
      isExistingCustomer: t.is_existing_customer === 1,
      customerName: text(t.customer_name, 191),
      customerPhone: phone(t.customer_number),
      address: text(t.address, 500),
      productId: t.product_id
        ? (products.get(String(t.product_id)) ?? null)
        : null,
      customProduct: text(t.custom_product, 255),
      media: text(t.media, 50),
      note: text(t.note, 2000),
      resultId: t.telesale_result_id
        ? (results.get(String(t.telesale_result_id)) ?? null)
        : null,
      salesmanId: t.salesman_id
        ? (users.get(String(t.salesman_id)) ?? null)
        : null,
      createdById: t.created_by
        ? (users.get(String(t.created_by)) ?? null)
        : null,
      deletedAt: date(t.deleted_at),
      createdAt: date(t.created_at) ?? undefined,
    });
    pairs.push([t.id, id]);
  }
  await prisma.telesale.createMany({ data });
  await ids.setMany('telesales', pairs);
  report.count('telesales', data.length);
}

async function confirmations(ctx: ImportContext) {
  const { prisma, legacy, ids, report } = ctx;
  const doneOptions = await ids.of('order_confirmation_options');
  for (const o of await legacy.rows<Row>(
    'SELECT * FROM order_confirmation_options ORDER BY id',
  )) {
    if (doneOptions.has(String(o.id))) continue;
    const type = OPTION_TYPE[String(o.type)];
    if (!type) continue;
    const name = text(o.name, 191) ?? `Option ${o.id}`;
    const row = await prisma.orderConfirmationOption.upsert({
      where: { type_name: { type, name } },
      create: {
        type,
        name,
        color: text(o.color, 20),
        sortOrder: Number(o.sort_order ?? 0),
        isActive: Number(o.status ?? 1) === 1,
      },
      update: {},
    });
    await ids.set('order_confirmation_options', o.id, row.id);
  }
  const options = await ids.of('order_confirmation_options');
  const optionNames = new Map(
    (
      await legacy.rows<Row>('SELECT id, name FROM order_confirmation_options')
    ).map((o) => [o.id, String(o.name).toLowerCase()]),
  );
  const done = await ids.of('order_confirmations');
  const orders = await ids.of('orders');
  const contacts = await ids.of('contacts');
  const users = await ids.of('users');
  const variants = await ids.of('product_variants');
  const products = await ids.of('products');
  const firstVariant = new Map<string, string>();
  for (const v of await prisma.productVariant.findMany({
    select: { id: true, productId: true },
    orderBy: [{ sortOrder: 'asc' }],
  })) {
    if (!firstVariant.has(v.productId)) firstVariant.set(v.productId, v.id);
  }
  const items = await legacy.rows<Row>(
    'SELECT * FROM order_confirmation_items ORDER BY id',
  );
  // New orders continue after the highest order number.
  const top = await prisma.order.aggregate({ _max: { numberValue: true } });
  let next = top._max.numberValue ?? 0;

  for (const c of await legacy.rows<Row>(
    'SELECT * FROM order_confirmations ORDER BY id',
  )) {
    if (done.has(String(c.id))) continue;
    const day = date(c.date) ?? date(c.created_at)!;
    const advance = Decimal.max(0, new Decimal(String(c.advance_amount ?? 0)));
    let orderId = c.order_id ? orders.get(String(c.order_id)) : undefined;
    if (orderId) {
      const taken = await prisma.orderConfirmation.findUnique({
        where: { orderId },
      });
      if (taken) orderId = undefined;
    }
    if (!orderId) {
      const customerId =
        contacts.get(String(c.contact_id)) ?? contacts.get('null')!;
      const customer = await prisma.contact.findUniqueOrThrow({
        where: { id: customerId },
        select: { name: true, phone: true },
      });
      const lines: Prisma.OrderItemCreateWithoutOrderInput[] = [];
      const extras: string[] = [];
      for (const i of items.filter((i) => i.order_confirmation_id === c.id)) {
        const productId = products.get(String(i.product_id));
        const variantId =
          variants.get(String(i.product_variant_id)) ??
          (productId ? firstVariant.get(productId) : undefined);
        const quantity = Math.max(1, Number(i.quantity ?? 1));
        const unitPrice = Decimal.max(
          0,
          new Decimal(String(i.unit_price ?? 0)),
        );
        if (!variantId) {
          extras.push(
            `${text(i.custom_product) ?? 'Unknown product'} × ${quantity} @ ${unitPrice.toFixed(2)}`,
          );
          continue;
        }
        lines.push({
          variant: { connect: { id: variantId } },
          quantity,
          unitPrice: unitPrice.toFixed(2),
          lineTotal: unitPrice.times(quantity).toFixed(2),
          sortOrder: lines.length,
        });
      }
      const goods = lines.reduce(
        (s, l) => s.plus(String(l.lineTotal)),
        new Decimal(0),
      );
      const selling = Decimal.max(0, new Decimal(String(c.selling_price ?? 0)));
      const shipping = Decimal.max(
        0,
        new Decimal(String(c.shipping_charge ?? 0)),
      );
      const grand = selling.plus(shipping);
      const delivery = optionNames.get(c.delivery_status_id) ?? 'pending';
      const status = DELIVERY_TO_ORDER[delivery] ?? OrderStatus.CONFIRMED;
      next += 1;
      const order = await prisma.order.create({
        data: {
          number: formatDocumentNumber('ORDER', next, day, 'Asia/Dhaka'),
          numberValue: next,
          source: OrderSource.CONFIRMATION,
          status,
          customer: { connect: { id: customerId } },
          paymentMethod: OrderPaymentMethod.COD,
          // Custom products are in the note, so the goods are what was sold.
          goodsTotal: Decimal.max(goods, selling).toFixed(2),
          shippingCharge: shipping.toFixed(2),
          grandTotal: Decimal.max(grand, goods.plus(shipping)).toFixed(2),
          paidAmount: Decimal.min(advance, grand).toFixed(2),
          recipientName:
            text(c.customer_name, 191) ?? customer.name.slice(0, 191),
          recipientPhone: c.mobile ? phone(c.mobile, 30) : customer.phone,
          street: text(c.address, 1000) ?? '-',
          note:
            extras.length > 0
              ? `Not in the catalogue: ${extras.join('; ')}`.slice(0, 2000)
              : null,
          ...(c.created_by && users.get(String(c.created_by))
            ? {
                createdBy: {
                  connect: { id: users.get(String(c.created_by))! },
                },
              }
            : {}),
          deletedAt: date(c.deleted_at),
          createdAt: date(c.created_at) ?? day,
          items: { create: lines },
          history: {
            create: [
              {
                from: null,
                to: OrderStatus.CONFIRMED,
                at: date(c.created_at) ?? day,
              },
              ...(status !== OrderStatus.CONFIRMED
                ? [
                    {
                      from: OrderStatus.CONFIRMED,
                      to: status,
                      at: date(c.updated_at) ?? day,
                      note: 'Old system: only the last status is known',
                    },
                  ]
                : []),
            ],
          },
          ...(advance.gt(0)
            ? {
                payments: {
                  create: {
                    gateway: OrderPaymentMethod.COD,
                    status: OrderPaymentState.SUCCESSFUL,
                    amount: advance.toFixed(2),
                    tranId: `LEGACY-OC-${c.id}`,
                    note: 'Advance taken in the old system',
                    createdAt: date(c.created_at) ?? day,
                  },
                },
              }
            : {}),
        },
      });
      orderId = order.id;
      report.count('orders made for confirmations');
    }
    const row = await prisma.orderConfirmation.create({
      data: {
        orderId,
        date: day,
        confirmationDate: date(c.confirmation_date),
        sourceMedia: text(c.source_media, 50),
        isOnline: c.order_type !== 'offline',
        orderPersonId: c.order_person_id
          ? (users.get(String(c.order_person_id)) ?? null)
          : null,
        advanceMediaId: c.advance_media_id
          ? (options.get(String(c.advance_media_id)) ?? null)
          : null,
        advanceAmount: advance.toFixed(2),
        cod: Decimal.max(0, new Decimal(String(c.cod ?? 0))).toFixed(2),
        note: text(c.note, 2000),
        deliveryStatusId: c.delivery_status_id
          ? (options.get(String(c.delivery_status_id)) ?? null)
          : null,
        deliveryById: c.delivery_by_id
          ? (options.get(String(c.delivery_by_id)) ?? null)
          : null,
        invoiceNo: text(c.invoice_no, 191),
        trackUrl: text(c.track_url, 500),
        deliveryNote: text(c.delivery_note, 2000),
        createdById: c.created_by
          ? (users.get(String(c.created_by)) ?? null)
          : null,
        deletedAt: date(c.deleted_at),
        createdAt: date(c.created_at) ?? undefined,
      },
    });
    await ids.set('order_confirmations', c.id, row.id);
    report.count('order confirmations');
  }
  await raiseSequence(prisma, 'ORDER', next);
}

async function shipments({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('courier_orders');
  const sales = await ids.of('sales');
  const users = await ids.of('users');
  const saleBranch = new Map(
    (await prisma.sale.findMany({ select: { id: true, branchId: true } })).map(
      (s) => [s.id, s.branchId],
    ),
  );
  for (const c of await legacy.rows<Row>(
    'SELECT * FROM courier_orders ORDER BY id',
  )) {
    if (done.has(String(c.id))) continue;
    const provider = String(c.provider ?? '').toUpperCase();
    const consignmentId = text(c.consignment_id, 60);
    if (!(provider in CourierProvider) || !consignmentId) {
      report.problem(
        'Courier parcel without a known courier or consignment id: skipped',
        `#${c.id}`,
      );
      continue;
    }
    const exists = await prisma.shipment.findUnique({
      where: {
        provider_consignmentId: {
          provider: provider as CourierProvider,
          consignmentId,
        },
      },
      select: { id: true },
    });
    if (exists) {
      await ids.set('courier_orders', c.id, exists.id);
      continue;
    }
    const saleId = c.sale_id ? sales.get(String(c.sale_id)) : undefined;
    const raw = json(c.raw_response) as Row | null;
    const events = (
      Array.isArray(raw?.webhook_events) ? raw.webhook_events : []
    )
      .map((e: Row) => {
        const payload = (e?.payload ?? {}) as Row;
        const status =
          text(payload.order_status, 100) ??
          text(payload.status, 100) ??
          text(payload.event, 100);
        const at = date(payload.timestamp) ?? date(e?.received_at);
        return status && at
          ? {
              source: ShipmentEventSource.IMPORT,
              status,
              message: text(payload.event, 500),
              at,
            }
          : null;
      })
      .filter(Boolean) as Prisma.ShipmentEventCreateWithoutShipmentInput[];
    const status = text(c.status, 100) ?? 'Pending';
    const area = [
      c.recipient_area_name,
      c.recipient_zone_name,
      c.recipient_city_name,
    ]
      .map((v) => text(v))
      .filter(Boolean)
      .join(', ');
    const row = await prisma.shipment.create({
      data: {
        provider: provider as CourierProvider,
        consignmentId,
        trackingCode: text(c.tracking_code, 60),
        invoiceNumber: text(c.merchant_order_id, 60),
        saleId: saleId ?? null,
        branchId: saleId ? (saleBranch.get(saleId) ?? null) : null,
        storeName: text(c.store_name, 191),
        recipientName: text(c.recipient_name, 191) ?? '-',
        recipientPhone: phone(c.recipient_phone, 30),
        address: text(c.recipient_address, 1000) ?? '-',
        area: area ? area.slice(0, 300) : null,
        itemType: text(c.item_type, 30),
        deliveryType: text(c.delivery_type, 30),
        quantity: c.item_quantity ? Number(c.item_quantity) : null,
        weightKg: c.item_weight ? String(c.item_weight) : null,
        amount: String(c.amount_to_collect ?? 0),
        isExchange: c.is_exchange === 1,
        note: text(c.special_instruction, 1000),
        status,
        state: stateOf(status) ?? ShipmentState.BOOKED,
        paymentStatus: text(c.payment_status, 50),
        deliveryFee: c.delivery_fee !== null ? String(c.delivery_fee) : null,
        discount: c.discount !== null ? String(c.discount) : null,
        bookedAt: date(c.courier_created_at) ?? date(c.created_at)!,
        statusAt: date(c.courier_updated_at) ?? date(c.updated_at),
        createdById: c.created_by
          ? (users.get(String(c.created_by)) ?? null)
          : null,
        createdAt: date(c.created_at) ?? undefined,
        events: { create: events },
      },
    });
    await ids.set('courier_orders', c.id, row.id);
    report.count('shipments');
    report.count('shipment events', events.length);
  }
}
