import { BadRequestException, ConflictException } from '@nestjs/common';
import { InMemoryDisk } from '@nestjs/storage';
import { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ScannerUnavailableError } from '../../../../src/infrastructure/scanner/malware-scanner.service.js';
import { FilesService } from '../../../../src/modules/files/files.service.js';

type Row = Record<string, unknown> & { id: string };

/** Enough of Prisma's `file` delegate, kept in a Map. */
function fakePrisma() {
  const rows = new Map<string, Row>();
  const defaults = {
    status: 'PENDING',
    variants: {},
    width: null,
    height: null,
    folderId: null,
    altText: null,
    scannedAt: null,
    legacyUrl: null,
  };
  const file = {
    create: vi.fn(async ({ data }: { data: Row }) => {
      const row = { ...defaults, ...data, createdAt: new Date() };
      rows.set(row.id, row);
      return row;
    }),
    update: vi.fn(
      async ({ where, data }: { where: { id: string }; data: Row }) => {
        const row = { ...rows.get(where.id)!, ...data };
        rows.set(where.id, row);
        return row;
      },
    ),
    findUnique: vi.fn(
      async ({ where }: { where: { id: string } }) =>
        rows.get(where.id) ?? null,
    ),
    findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.map((id) => rows.get(id)).filter(Boolean),
    ),
    deleteMany: vi.fn(
      async ({ where }: { where: { id: { in: string[] } } }) => {
        for (const id of where.id.in) rows.delete(id);
        return { count: where.id.in.length };
      },
    ),
    delete: vi.fn(async ({ where }: { where: { id: string } }) => {
      rows.delete(where.id);
    }),
  };
  return { rows, prisma: { file } };
}

const jpeg = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 3, background: '#2b8768' },
  })
    .jpeg()
    .toBuffer();

const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

describe('FilesService', () => {
  let disk: InMemoryDisk;
  let db: ReturnType<typeof fakePrisma>;
  let scanner: {
    scans: ReturnType<typeof vi.fn>;
    scan: ReturnType<typeof vi.fn>;
  };
  let queue: { add: ReturnType<typeof vi.fn> };
  let service: FilesService;

  beforeEach(() => {
    disk = new InMemoryDisk();
    db = fakePrisma();
    scanner = {
      scans: vi.fn(() => true),
      scan: vi.fn(async () => ({ clean: true })),
    };
    queue = { add: vi.fn() };
    service = new FilesService(
      db.prisma as never,
      disk,
      disk,
      scanner as never,
      queue as never,
      { get: () => 'https://api.example.com' } as never,
    );
  });

  it('stores a media image with its size and smaller WebP copies', async () => {
    const file = await service.store({
      buffer: await jpeg(1200, 800),
      originalName: 'banner.jpg',
      purpose: 'MEDIA',
      uploadedById: 'u1',
    });
    expect(file).toMatchObject({
      status: 'READY',
      kind: 'IMAGE',
      mimeType: 'image/jpeg',
      width: 1200,
      height: 800,
      isPublic: true,
    });
    expect(file.key).toMatch(/^media\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.jpg$/);
    // 1920 is wider than the image: no copy.
    expect(Object.keys(file.variants as object)).toEqual(['320', '960']);
    expect(disk.keys()).toHaveLength(3);
    expect(service.publicUrl(file, 300)).toBe(
      `https://api.example.com/api/public/files/${file.id}-320.webp`,
    );
    expect(service.publicUrl(file)).toBe(
      `https://api.example.com/api/public/files/${file.id}.jpg`,
    );
  });

  it('refuses a type the purpose does not take, storing nothing', async () => {
    await expect(
      service.store({
        buffer: Buffer.from('<svg onload="x()"/>'),
        originalName: 'logo.png',
        purpose: 'MEDIA',
        uploadedById: 'u1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(disk.keys()).toEqual([]);
    expect(db.rows.size).toBe(0);
  });

  it('deletes a file the scanner finds malware in, and says so (422)', async () => {
    scanner.scan.mockResolvedValueOnce({
      clean: false,
      signature: 'Eicar-Signature',
    });
    await expect(
      service.store({
        buffer: PDF,
        originalName: 'invoice.pdf',
        purpose: 'EMPLOYEE_DOCUMENT',
        uploadedById: 'u1',
      }),
    ).rejects.toThrow(/Eicar-Signature/);
    expect(disk.keys()).toEqual([]);
    expect(db.rows.size).toBe(0);
  });

  it('keeps a file waiting (SCANNING) while the scanner is down, then scans it', async () => {
    scanner.scan.mockRejectedValueOnce(
      new ScannerUnavailableError('connect ECONNREFUSED'),
    );
    const file = await service.store({
      buffer: PDF,
      originalName: 'contract.pdf',
      purpose: 'EMPLOYEE_DOCUMENT',
      uploadedById: 'u1',
    });
    expect(file.status).toBe('SCANNING');
    expect(queue.add).toHaveBeenCalledWith(
      'scan',
      { fileId: file.id },
      expect.objectContaining({ jobId: `scan:${file.id}` }),
    );
    // No link until it is scanned.
    expect(await service.url(file)).toBeNull();

    expect(await service.rescan(file.id)).toBe('READY');
    expect(db.rows.get(file.id)).toMatchObject({ status: 'READY' });
  });

  it('rejects a waiting file a later scan finds malware in', async () => {
    scanner.scan
      .mockRejectedValueOnce(new ScannerUnavailableError('down'))
      .mockResolvedValueOnce({ clean: false, signature: 'Trojan.X' });
    const file = await service.store({
      buffer: PDF,
      originalName: 'contract.pdf',
      purpose: 'EMPLOYEE_DOCUMENT',
      uploadedById: 'u1',
    });
    expect(await service.rescan(file.id)).toBe('REJECTED');
    expect(disk.keys()).toEqual([]);
    // The row stays, so records pointing at it can say why.
    expect(db.rows.get(file.id)).toMatchObject({ status: 'REJECTED' });
  });

  it('stores app-made images as given, without a scan', async () => {
    const file = await service.storeImage({
      purpose: 'EMPLOYEE_PHOTO',
      buffer: Buffer.from('webp'),
      width: 512,
      height: 512,
      variants: { 128: Buffer.from('thumb') },
      originalName: 'photo.webp',
      uploadedById: 'u1',
    });
    expect(scanner.scan).not.toHaveBeenCalled();
    expect(file).toMatchObject({ status: 'READY', isPublic: false });
    expect(disk.keys().sort()).toEqual(
      [file.key, file.key.replace('.webp', '-128.webp')].sort(),
    );
  });

  it('deletes rows, then objects; refuses (409) while a record uses a file', async () => {
    const file = await service.store({
      buffer: PDF,
      originalName: 'a.pdf',
      purpose: 'MEDIA',
      uploadedById: 'u1',
    });
    db.prisma.file.deleteMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('FK', {
        code: 'P2003',
        clientVersion: 'test',
      }),
    );
    await expect(service.remove([file.id])).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(disk.keys()).toHaveLength(1);

    expect(await service.remove([file.id, 'missing'])).toBe(1);
    expect(disk.keys()).toEqual([]);
  });
});
