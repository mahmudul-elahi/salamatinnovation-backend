import { FilePurpose, Gender, type PrismaClient } from '@prisma/client';
import { squareWebp } from '../../../src/infrastructure/images/image-processor.js';
import {
  PHOTO_FORMATS,
  PHOTO_SIZE,
  PHOTO_THUMB_SIZE,
} from '../../../src/modules/employees/photo.constants.js';
import { GALLERY_MAX_EDGE } from '../../../src/modules/product-content/services/product-media.service.js';
import { BRANCH_SETTINGS } from '../../../src/modules/settings/definitions/branch.settings.js';
import { COMPANY_SETTINGS } from '../../../src/modules/settings/definitions/company.settings.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';
import { appServices, fileServices } from '../lib/services.js';

type Row = Record<string, any>;
type Services = ReturnType<typeof fileServices>;

/** Where Laravel's links point: its MinIO bucket on the office network. */
const STORED = (
  process.env.LEGACY_MEDIA_STORED_URL ??
  'http://192.168.68.63:9000/salamat-innovation'
).replace(/\/+$/, '');
/** Where that bucket can be read now (the same, unless it was moved). */
const SOURCE = (process.env.LEGACY_MEDIA_BASE_URL ?? STORED).replace(
  /\/+$/,
  '',
);
/**
 * Laravel's own `storage` folder, for paths without a host
 * ("sell-device-requests/…"); unset: those are reported.
 */
const STORAGE = process.env.LEGACY_STORAGE_URL?.replace(/\/+$/, '');
const PARALLEL = Number(process.env.LEGACY_MEDIA_PARALLEL ?? 6);

/** A Laravel image value (a link, a path or a JSON list) → its links. */
function links(value: unknown): string[] {
  const raw = text(value);
  if (!raw) return [];
  let list: unknown[] = [raw];
  if (raw.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      /* a plain value */
    }
  }
  return list.map((v) => String(v ?? '').trim()).filter(Boolean);
}

/** The link to download from; null when nothing can serve it. */
function source(link: string): string | null {
  if (/^https?:\/\//i.test(link)) {
    return link.startsWith(STORED) ? SOURCE + link.slice(STORED.length) : link;
  }
  const path = link.replace(/^\/+/, '');
  // "sell-device-requests/…", "attendance/…": a path in the same bucket.
  if (path.includes('/')) return `${SOURCE}/${path}`;
  // Bare names like "1__6821ed2e4a43d__.jpg" were on the old server's disk.
  return STORAGE ? `${STORAGE}/${path}` : null;
}

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Runs the jobs a few at a time. */
async function inParallel<T>(items: T[], job: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, PARALLEL) }, async () => {
      while (next < items.length) await job(items[next++]!);
    }),
  );
}

/** Keeps the Laravel link on the file, for the 301 from old links. */
async function remember(prisma: PrismaClient, fileId: string, link: string) {
  if (!/^https?:\/\//i.test(link)) return;
  const taken = await prisma.file.findUnique({
    where: { legacyUrl: link },
    select: { id: true },
  });
  if (!taken) {
    await prisma.file.update({
      where: { id: fileId },
      data: { legacyUrl: link },
    });
  }
}

/**
 * Laravel's pictures and files, copied into the file store the way the app
 * stores an upload: the media library (folders kept), then every record's
 * own images as public WebP in the sizes its screen uses, product and
 * pre-owned galleries, sell request photos, logos in the settings, staff
 * and customer photos, job applications with their CVs, and the bills on
 * expenses, deposits and withdrawals. Each file keeps its Laravel link for
 * redirects. A record that already has its image is skipped, so the step
 * can run again after a failure. Links nothing can serve (files of the old
 * server's disk) are reported.
 */
export const mediaStep: ImportStep = {
  name: 'media',
  description:
    'media library, record images, galleries, logos, photos, CVs, bills',
  async run(ctx) {
    const services = fileServices(ctx.prisma);
    const reachable = await fetch(SOURCE, {
      method: 'HEAD',
      signal: AbortSignal.timeout(10_000),
    }).then(
      () => true,
      () => false,
    );
    if (!reachable) {
      ctx.report.problem(
        'Media source unreachable: media step skipped (set LEGACY_MEDIA_BASE_URL)',
        SOURCE,
      );
      return;
    }
    await library(ctx, services);
    await recordImages(ctx, services);
    await productGalleries(ctx, services);
    await preOwnedGalleries(ctx, services);
    await sellRequestPhotos(ctx, services);
    await settingsImages(ctx, services);
    await photos(ctx, services);
    await applicants(ctx, services);
    await bills(ctx, services);
    await selfies(ctx, services);
  },
};

/** Downloads a link and stores it; null (reported) when it cannot. */
function fetcher({ report }: ImportContext) {
  return async (
    link: string,
    what: string,
    store: (buffer: Buffer) => Promise<string>,
  ): Promise<string | null> => {
    const url = source(link);
    if (!url) {
      report.problem(
        "Image on the old server's disk (set LEGACY_STORAGE_URL): not imported",
        `${what}: ${link}`,
      );
      return null;
    }
    try {
      return await store(await download(url));
    } catch (err) {
      report.problem(
        'File not imported',
        `${what}: ${link} (${(err as Error).message})`,
      );
      return null;
    }
  };
}

async function library(ctx: ImportContext, { files }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const done = await ids.of('media_folders');
  const folders = await legacy.rows<Row>(
    'SELECT * FROM media_folders ORDER BY id',
  );
  // Parents first.
  const byId = new Map(folders.map((f) => [f.id, f]));
  const depth = (f: Row): number =>
    f.parent_id && byId.has(f.parent_id) && f.parent_id !== f.id
      ? 1 + depth(byId.get(f.parent_id)!)
      : 0;
  for (const f of [...folders].sort((a, b) => depth(a) - depth(b))) {
    if (done.has(String(f.id))) continue;
    const row = await prisma.fileFolder.create({
      data: {
        name: text(f.name, 191) ?? `Folder ${f.id}`,
        parentId: f.parent_id ? (done.get(String(f.parent_id)) ?? null) : null,
        createdAt: date(f.created_at) ?? undefined,
      },
    });
    await ids.set('media_folders', f.id, row.id);
  }
  report.count('media folders', folders.length);

  const media = await ids.of('media');
  const get = fetcher(ctx);
  const rows = (
    await legacy.rows<Row>(
      `SELECT * FROM media WHERE collection_name = 'global_media' ORDER BY id`,
    )
  ).filter((m) => !media.has(String(m.id)));
  await inParallel(rows, async (m) => {
    const link = `${STORED}/${m.id}/${encodeURIComponent(m.file_name)}`;
    const props = (
      typeof m.custom_properties === 'string'
        ? JSON.parse(m.custom_properties || '{}')
        : (m.custom_properties ?? {})
    ) as Row;
    const fileId = await get(link, `media #${m.id}`, async (buffer) => {
      const file = await files.store({
        buffer,
        originalName: m.file_name,
        purpose: FilePurpose.MEDIA,
        uploadedById: null,
        folderId: done.get(String(m.model_id)) ?? null,
        altText: text(props.alt_text, 255),
      });
      return file.id;
    });
    if (!fileId) return;
    await remember(prisma, fileId, link);
    await ids.set('media', m.id, fileId);
    report.count('media library files');
  });
}

interface Target {
  table: string;
  column: string;
  /** legacy_id_map entity. */
  entity: string;
  model: string;
  field: string;
  maxEdge: number;
  label: string;
  where?: string;
}

/** Laravel column → the record's file column, with the app's sizes. */
const TARGETS: Target[] = [
  ...(
    [
      ['primary_logo', 'logoFileId', 320, 'Logo'],
      ['secondary_logo', 'secondaryLogoFileId', 320, 'Secondary logo'],
      ['shop_banner', 'shopBannerFileId', 1600, 'Shop banner'],
      ['info_banner', 'infoBannerFileId', 1600, 'Info banner'],
    ] as const
  ).map(([column, field, maxEdge, label]) => ({
    table: 'brands',
    column,
    entity: 'brands',
    model: 'brand',
    field,
    maxEdge,
    label,
  })),
  ...(
    [
      ['logo', 'logoFileId', 320, 'Logo'],
      ['secondary_logo', 'secondaryLogoFileId', 320, 'Secondary logo'],
      ['banner', 'bannerFileId', 1600, 'Banner'],
      ['info_banner', 'infoBannerFileId', 1600, 'Info banner'],
    ] as const
  ).map(([column, field, maxEdge, label]) => ({
    table: 'categories',
    column,
    entity: 'categories',
    model: 'category',
    field,
    maxEdge,
    label,
  })),
  {
    table: 'products',
    column: 'thumbnail_image',
    entity: 'products',
    model: 'product',
    field: 'thumbnailFileId',
    maxEdge: 800,
    label: 'Thumbnail',
  },
  ...(
    [
      ['primary_logo', 'primaryLogoFileId', 1200, 'Primary logo'],
      ['secondary_logo', 'secondaryLogoFileId', 1200, 'Secondary logo'],
      ['shop_banner', 'shopBannerFileId', 1920, 'Shop banner'],
      ['info_banner', 'infoBannerFileId', 1920, 'Info banner'],
    ] as const
  ).map(([column, field, maxEdge, label]) => ({
    table: 'pages',
    column,
    entity: 'pages',
    model: 'page',
    field,
    maxEdge,
    label,
  })),
  {
    table: 'sliders',
    column: 'image',
    entity: 'sliders',
    model: 'slider',
    field: 'imageFileId',
    maxEdge: 1920,
    label: 'Image',
  },
  {
    table: 'popup_dialogs',
    column: 'image',
    entity: 'popup_dialogs',
    model: 'popup',
    field: 'imageFileId',
    maxEdge: 1200,
    label: 'Image',
  },
  {
    table: 'popup_dialogs',
    column: 'mobile_image',
    entity: 'popup_dialogs',
    model: 'popup',
    field: 'mobileImageFileId',
    maxEdge: 1000,
    label: 'Mobile image',
  },
  {
    table: 'news',
    column: 'image',
    entity: 'news',
    model: 'newsPost',
    field: 'imageFileId',
    maxEdge: 1600,
    label: 'Image',
  },
  {
    table: 'blog_posts',
    column: 'thumbnail',
    entity: 'blog_posts',
    model: 'blogPost',
    field: 'thumbnailFileId',
    maxEdge: 960,
    label: 'Thumbnail',
  },
  {
    table: 'blog_posts',
    column: 'banner',
    entity: 'blog_posts',
    model: 'blogPost',
    field: 'bannerFileId',
    maxEdge: 1920,
    label: 'Banner',
  },
  {
    table: 'outlets',
    column: 'image',
    entity: 'outlets',
    model: 'outlet',
    field: 'imageFileId',
    maxEdge: 1600,
    label: 'Image',
  },
  {
    table: 'careers',
    column: 'image',
    entity: 'careers',
    model: 'career',
    field: 'imageFileId',
    maxEdge: 1600,
    label: 'Image',
  },
  {
    table: 'offers',
    column: 'banner',
    entity: 'offers',
    model: 'offer',
    field: 'bannerFileId',
    maxEdge: 1600,
    label: 'Banner',
  },
  {
    table: 'elites',
    column: 'logo',
    entity: 'elites',
    model: 'eliteTier',
    field: 'logoFileId',
    maxEdge: 320,
    label: 'Logo',
  },
  {
    table: 'elites',
    column: 'banner',
    entity: 'elites',
    model: 'eliteTier',
    field: 'bannerFileId',
    maxEdge: 1600,
    label: 'Banner',
  },
  {
    table: 'emi_banks',
    column: 'logo',
    entity: 'emi_banks',
    model: 'emiBank',
    field: 'logoFileId',
    maxEdge: 320,
    label: 'Logo',
  },
  {
    table: 'payment_methods',
    column: 'logo',
    entity: 'payment_methods',
    model: 'paymentMethod',
    field: 'logoFileId',
    maxEdge: 256,
    label: 'Logo',
  },
  {
    table: 'expense_categories',
    column: 'logo',
    entity: 'expense_categories',
    model: 'account',
    field: 'logoFileId',
    maxEdge: 256,
    label: 'Logo',
  },
];

type Delegate = {
  findUnique(args: unknown): Promise<Record<string, unknown> | null>;
  update(args: unknown): Promise<unknown>;
};

async function recordImages(ctx: ImportContext, { images }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const get = fetcher(ctx);
  for (const t of TARGETS) {
    const map = await ids.of(t.entity);
    const model = (prisma as unknown as Record<string, Delegate>)[t.model]!;
    const jobs: { id: string; link: string; legacyId: number }[] = [];
    for (const r of await legacy.rows<Row>(
      `SELECT id, \`${t.column}\` v FROM \`${t.table}\` WHERE \`${t.column}\` IS NOT NULL AND \`${t.column}\` <> '' ORDER BY id`,
    )) {
      const id = map.get(String(r.id));
      const link = links(r.v)[0];
      if (!id || !link) continue;
      // Merged records (brands by name…) take the first image.
      if (jobs.some((j) => j.id === id)) continue;
      jobs.push({ id, link, legacyId: r.id });
    }
    await inParallel(jobs, async ({ id, link, legacyId }) => {
      const row = await model.findUnique({
        where: { id },
        select: { [t.field]: true },
      });
      if (!row || row[t.field]) return;
      const fileId = await get(
        link,
        `${t.table} #${legacyId} ${t.column}`,
        (b) => images.store(b, t.maxEdge, t.label),
      );
      if (!fileId) return;
      await remember(prisma, fileId, link);
      await model.update({ where: { id }, data: { [t.field]: fileId } });
      report.count(`images: ${t.table}.${t.column}`);
    });
  }
  const [seo] = await legacy.rows<{ n: number }>(
    `SELECT COUNT(*) n FROM seo WHERE image IS NOT NULL AND image <> ''`,
  );
  if (seo?.n) {
    report.problem(
      'SEO share images: the new SEO has no image of its own (the product image is used)',
      `${seo.n} rows`,
    );
  }
}

async function productGalleries(ctx: ImportContext, { images }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const done = await ids.of('product_images');
  const products = await ids.of('products');
  const values = await ids.of('attribute_values');
  const get = fetcher(ctx);
  const rows = (
    await legacy.rows<Row>(
      'SELECT * FROM product_images WHERE deleted_at IS NULL ORDER BY product_id, `order`, id',
    )
  ).filter(
    (r) => !done.has(String(r.id)) && products.has(String(r.product_id)),
  );
  await inParallel(rows, async (r) => {
    const link = links(r.image_path)[0];
    if (!link) return;
    const fileId = await get(link, `product image #${r.id}`, (b) =>
      images.store(b, GALLERY_MAX_EDGE, 'Product image'),
    );
    if (!fileId) return;
    await remember(prisma, fileId, link);
    const row = await prisma.productImage.create({
      data: {
        productId: products.get(String(r.product_id))!,
        attributeValueId: r.attribute_value_id
          ? (values.get(String(r.attribute_value_id)) ?? null)
          : null,
        fileId,
        altText: text(r.alt_text, 255),
        sortOrder: Number(r.order ?? 0),
        isPrimary: r.is_primary === 1,
        createdAt: date(r.created_at) ?? undefined,
      },
    });
    await ids.set('product_images', r.id, row.id);
    report.count('product images');
  });
  const [colors] = await legacy.rows<{ n: number }>(
    'SELECT COUNT(*) n FROM product_colors',
  );
  if (colors?.n) {
    report.problem(
      'Colour galleries of the 2024 product screen (product_colors, files of the old server): not imported',
      `${colors.n} rows`,
    );
  }
}

async function preOwnedGalleries(ctx: ImportContext, { images }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const preOwned = await ids.of('pre_owneds');
  const get = fetcher(ctx);
  const gallery = await legacy.rows<Row>(
    'SELECT * FROM pre_owned_images ORDER BY id',
  );
  const jobs: { preOwnedId: string; links: string[]; legacyId: number }[] = [];
  for (const p of await legacy.rows<Row>(
    'SELECT id, thumbnail_image FROM pre_owneds WHERE deleted_at IS NULL ORDER BY id',
  )) {
    const preOwnedId = preOwned.get(String(p.id));
    if (!preOwnedId) continue;
    // The thumbnail first, then the gallery, each link once.
    const all = [
      ...links(p.thumbnail_image),
      ...gallery
        .filter((g) => g.pre_owned_id === p.id)
        .flatMap((g) => links(g.image)),
    ];
    jobs.push({ preOwnedId, links: [...new Set(all)], legacyId: p.id });
  }
  await inParallel(jobs, async ({ preOwnedId, links: list, legacyId }) => {
    if (await prisma.preOwnedImage.count({ where: { preOwnedId } })) return;
    for (const [sortOrder, link] of list.entries()) {
      const fileId = await get(link, `pre-owned #${legacyId}`, (b) =>
        images.store(b, 1600, 'Photo'),
      );
      if (!fileId) continue;
      await remember(prisma, fileId, link);
      await prisma.preOwnedImage.create({
        data: { preOwnedId, fileId, sortOrder },
      });
      report.count('pre-owned photos');
    }
  });
}

async function sellRequestPhotos(ctx: ImportContext, { images }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const requests = await ids.of('sell_device_requests');
  const get = fetcher(ctx);
  const byRequest = new Map<string, string[]>();
  for (const i of await legacy.rows<Row>(
    'SELECT * FROM sell_device_request_images ORDER BY id',
  )) {
    const requestId = requests.get(String(i.sell_device_request_id));
    if (!requestId) continue;
    byRequest.set(requestId, [
      ...(byRequest.get(requestId) ?? []),
      ...links(i.image),
    ]);
  }
  await inParallel([...byRequest], async ([requestId, list]) => {
    if (await prisma.sellRequestImage.count({ where: { requestId } })) return;
    for (const [sortOrder, link] of list.entries()) {
      const fileId = await get(link, 'sell request photo', (b) =>
        images.store(b, 1600, 'Photo'),
      );
      if (!fileId) continue;
      await remember(prisma, fileId, link);
      await prisma.sellRequestImage.create({
        data: { requestId, fileId, sortOrder },
      });
      report.count('sell request photos');
    }
  });
}

/** Logos and icons of the company and of each shop. */
async function settingsImages(ctx: ImportContext, { images }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const { settings } = appServices(prisma);
  const actor = (
    await prisma.user.findFirstOrThrow({ where: { isSuperAdmin: true } })
  ).id;
  const get = fetcher(ctx);
  const KEYS: Record<string, string> = {
    company_logo: 'logo',
    company_secondary_logo: 'secondaryLogo',
    company_icon: 'icon',
    company_banner: 'banner',
    share_icon: 'shareIcon',
  };
  for (const r of await legacy.rows<Row>(
    `SELECT name, value, context, settingable_id FROM settings WHERE name IN (${Object.keys(
      KEYS,
    )
      .map((k) => `'${k}'`)
      .join(',')}) AND value IS NOT NULL AND value <> ''`,
  )) {
    const key = KEYS[r.name]!;
    const group = (
      r.context === 'tenant' ? BRANCH_SETTINGS : COMPANY_SETTINGS
    ) as typeof COMPANY_SETTINGS;
    const slot = (
      group.images as Record<string, { maxEdge: number }> | undefined
    )?.[key];
    if (!slot) {
      report.problem(
        'Settings image with no place here',
        `${r.context}.${r.name}`,
      );
      continue;
    }
    const branchId =
      r.context === 'tenant'
        ? await ids.get('tenants', r.settingable_id)
        : null;
    if (r.context === 'tenant' && !branchId) continue;
    const target = branchId ? { branchId } : {};
    const current = (await settings.get(group, target)) as Record<
      string,
      unknown
    >;
    if (current[key]) continue;
    const link = links(r.value)[0]!;
    const fileId = await get(link, `settings ${r.name}`, (b) =>
      images.store(b, slot.maxEdge, key, actor),
    );
    if (!fileId) continue;
    await remember(prisma, fileId, link);
    await settings.setImage(group, key, fileId, actor, target);
    report.count('settings images');
  }
}

/** Staff photos (512 px square, as the employee screen makes them) and customer photos. */
async function photos(ctx: ImportContext, { files, party }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const get = fetcher(ctx);
  const users = await ids.of('users');
  const contacts = await ids.of('contacts');
  for (const m of await legacy.rows<Row>(
    `SELECT * FROM media WHERE collection_name IN ('profile_picture', 'customer_profile_picture') ORDER BY id DESC`,
  )) {
    const link = `${STORED}/${m.id}/${encodeURIComponent(m.file_name)}`;
    if (m.model_type === 'App\\Models\\User') {
      const userId = users.get(String(m.model_id));
      const employee = userId
        ? await prisma.employee.findUnique({
            where: { userId },
            select: { photoFileId: true },
          })
        : null;
      if (!employee || employee.photoFileId) continue;
      const fileId = await get(
        link,
        `staff photo #${m.model_id}`,
        async (b) => {
          const [photo, thumb] = await squareWebp(
            b,
            [PHOTO_SIZE, PHOTO_THUMB_SIZE],
            {
              formats: PHOTO_FORMATS,
            },
          );
          const stored = await files.storeImage({
            purpose: FilePurpose.EMPLOYEE_PHOTO,
            buffer: photo!.buffer,
            width: photo!.width,
            height: photo!.height,
            variants: { [PHOTO_THUMB_SIZE]: thumb!.buffer },
            originalName: 'photo.webp',
            uploadedById: null,
          });
          return stored.id;
        },
      );
      if (!fileId) continue;
      await remember(prisma, fileId, link);
      await prisma.employee.update({
        where: { userId: userId! },
        data: { photoFileId: fileId },
      });
      report.count('staff photos');
    } else if (m.model_type === 'App\\Models\\Contact\\Contact') {
      const contactId = contacts.get(String(m.model_id));
      const contact = contactId
        ? await prisma.contact.findUnique({
            where: { id: contactId },
            select: { photoFileId: true },
          })
        : null;
      if (!contactId || !contact || contact.photoFileId) continue;
      const fileId = await get(link, `customer photo #${m.model_id}`, (b) =>
        party.storeImage(
          {
            buffer: b,
            originalname: m.file_name,
            mimetype: m.mime_type,
            size: b.length,
          } as never,
          'photo',
          null as unknown as string,
        ),
      );
      if (!fileId) continue;
      await remember(prisma, fileId, link);
      await prisma.contact.update({
        where: { id: contactId },
        data: { photoFileId: fileId },
      });
      report.count('customer photos');
    }
  }
}

/** Job applications: each needs its CV. */
async function applicants(ctx: ImportContext, { files }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const done = await ids.of('career_applies');
  const careers = await ids.of('careers');
  const get = fetcher(ctx);
  const rows = (
    await legacy.rows<Row>(
      'SELECT * FROM career_applies WHERE deleted_at IS NULL ORDER BY id',
    )
  ).filter((a) => !done.has(String(a.id)));
  const store = (name: string) => async (buffer: Buffer) =>
    (
      await files.store({
        buffer,
        originalName: name,
        purpose: FilePurpose.JOB_APPLICATION,
        uploadedById: null,
      })
    ).id;
  await inParallel(rows, async (a) => {
    const careerId = careers.get(String(a.career_id));
    const cvLink = links(a.cv)[0];
    if (!careerId || !cvLink) {
      report.problem(
        careerId
          ? 'Job application without a CV: not imported (a CV is required)'
          : 'Job application for an opening Laravel erased: not imported',
        `#${a.id} ${text(a.name) ?? ''}`,
      );
      return;
    }
    const name = (l: string) =>
      decodeURIComponent(l.split('/').pop() ?? 'file');
    const cvFileId = await get(cvLink, `CV #${a.id}`, store(name(cvLink)));
    if (!cvFileId) return;
    await remember(prisma, cvFileId, cvLink);
    const photoLink = links(a.photo)[0];
    const photoFileId = photoLink
      ? await get(photoLink, `applicant photo #${a.id}`, store(name(photoLink)))
      : null;
    if (photoFileId && photoLink)
      await remember(prisma, photoFileId, photoLink);
    const gender = String(a.gender ?? '').toUpperCase();
    const row = await prisma.jobApplicant.create({
      data: {
        careerId,
        name: text(a.name, 150) ?? '-',
        email: text(a.email, 255) ?? '-',
        phone: text(a.phone, 20) ?? '-',
        gender: gender in Gender ? (gender as Gender) : null,
        age: a.age ? Number(a.age) || null : null,
        department: text(a.deparment, 100),
        skills: text(a.skills, 500),
        reasonToJoin: text(a.reason_of_join, 500),
        whyChooseYou: text(a.choos_reason, 500),
        cvFileId,
        photoFileId,
        createdAt: date(a.created_at) ?? undefined,
      },
    });
    await ids.set('career_applies', a.id, row.id);
    report.count('job applicants');
  });
}

/** Bills on expenses, deposits and withdrawals. */
async function bills(ctx: ImportContext, { files }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const done = await ids.of('attachments');
  const get = fetcher(ctx);
  const ENTITY: Record<string, string> = {
    'App\\Models\\Pos\\Expense\\Expense': 'expenses',
    'App\\Models\\Pos\\Investment\\Investment': 'investments',
    'App\\Models\\Pos\\Income\\Income': 'incomes',
  };
  const rows = (
    await legacy.rows<Row>('SELECT * FROM attachments ORDER BY id')
  ).filter((a) => !done.has(String(a.id)));
  for (const a of rows) {
    const entity = ENTITY[a.model_type];
    const moneyEntryId = entity ? await ids.get(entity, a.model_id) : null;
    const link = links(a.link)[0];
    if (!moneyEntryId || !link) {
      report.problem(
        'Attachment of a record not imported',
        `#${a.id} ${a.model_type}`,
      );
      continue;
    }
    const fileId = await get(
      link,
      `bill #${a.id}`,
      async (buffer) =>
        (
          await files.store({
            buffer,
            originalName: decodeURIComponent(link.split('/').pop() ?? 'bill'),
            purpose: FilePurpose.MONEY_ATTACHMENT,
            uploadedById: null,
          })
        ).id,
    );
    if (!fileId) continue;
    await remember(prisma, fileId, link);
    const row = await prisma.moneyEntryAttachment.create({
      data: {
        moneyEntryId,
        fileId,
        createdAt: date(a.created_at) ?? undefined,
      },
    });
    await ids.set('attachments', a.id, row.id);
    report.count('bills on money entries');
  }
  // The older expense screen kept its bills in the media table.
  for (const m of await legacy.rows<Row>(
    `SELECT * FROM media WHERE model_type = 'App\\\\Models\\\\Pos\\\\Expense\\\\Expense' ORDER BY id`,
  )) {
    const key = `media-${m.id}`;
    if (done.has(key)) continue;
    const moneyEntryId = await ids.get('expenses', m.model_id);
    if (!moneyEntryId) continue;
    const link = `${STORED}/${m.id}/${encodeURIComponent(m.file_name)}`;
    const fileId = await get(
      link,
      `expense bill media #${m.id}`,
      async (buffer) =>
        (
          await files.store({
            buffer,
            originalName: m.file_name,
            purpose: FilePurpose.MONEY_ATTACHMENT,
            uploadedById: null,
          })
        ).id,
    );
    if (!fileId) continue;
    await remember(prisma, fileId, link);
    const row = await prisma.moneyEntryAttachment.create({
      data: {
        moneyEntryId,
        fileId,
        createdAt: date(m.created_at) ?? undefined,
      },
    });
    await ids.set('attachments', key, row.id);
    report.count('bills on money entries');
  }
}

/** Punch-in and punch-out selfies, as the punch screen stores them. */
async function selfies(ctx: ImportContext, { files }: Services) {
  const { prisma, legacy, ids, report } = ctx;
  const sessions = await ids.of('attendance_details');
  const get = fetcher(ctx);
  const jobs: {
    sessionId: string;
    field: 'inSelfieFileId' | 'outSelfieFileId';
    link: string;
  }[] = [];
  for (const d of await legacy.rows<Row>(
    `SELECT id, in_selfie, out_selfie FROM attendance_details
     WHERE (in_selfie IS NOT NULL AND in_selfie <> '') OR (out_selfie IS NOT NULL AND out_selfie <> '')
     ORDER BY id`,
  )) {
    const sessionId = sessions.get(String(d.id));
    if (!sessionId) continue;
    const inLink = links(d.in_selfie)[0];
    const outLink = links(d.out_selfie)[0];
    if (inLink) jobs.push({ sessionId, field: 'inSelfieFileId', link: inLink });
    if (outLink)
      jobs.push({ sessionId, field: 'outSelfieFileId', link: outLink });
  }
  await inParallel(jobs, async ({ sessionId, field, link }) => {
    const row = await prisma.attendanceSession.findUnique({
      where: { id: sessionId },
      select: { [field]: true },
    });
    if (!row || (row as Record<string, unknown>)[field]) return;
    const fileId = await get(
      link,
      `selfie ${link}`,
      async (buffer) =>
        (
          await files.store({
            buffer,
            originalName: link.split('/').pop() ?? 'selfie.jpg',
            purpose: FilePurpose.ATTENDANCE_SELFIE,
            uploadedById: null,
          })
        ).id,
    );
    if (!fileId) return;
    await remember(prisma, fileId, link);
    await prisma.attendanceSession.update({
      where: { id: sessionId },
      data: { [field]: fileId },
    });
    report.count('attendance selfies');
  });
}
