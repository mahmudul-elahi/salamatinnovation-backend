import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { PaginationDto } from '../../../../src/common/pagination/pagination.dto.js';
import { PeriodQueryDto } from '../../../../src/modules/accounting/dto/common.dto.js';
import { ContactQueryDto } from '../../../../src/modules/contacts/dto/contact.dto.js';
import { FileListQueryDto } from '../../../../src/modules/files/dto/file.dto.js';

async function limitErrors<T extends object>(
  type: new () => T,
  query: Record<string, string>,
): Promise<string[]> {
  const errors = await validate(plainToInstance(type, query));
  return errors
    .filter((e) => e.property === 'limit')
    .flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('page size limits', () => {
  it('keeps 100 as the usual largest page', async () => {
    expect(await limitErrors(PaginationDto, { limit: '100' })).toEqual([]);
    expect(await limitErrors(PaginationDto, { limit: '101' })).toEqual([
      'limit must not be greater than 100',
    ]);
  });

  it('lets the people list take 1000', async () => {
    expect(await limitErrors(ContactQueryDto, { limit: '1000' })).toEqual([]);
    expect(await limitErrors(ContactQueryDto, { limit: '1001' })).toEqual([
      'limit must not be greater than 1000',
    ]);
  });

  it('lets a dated list take 1000 for one day only', async () => {
    const day = { from: '2026-12-10', to: '2026-12-10', limit: '1000' };
    expect(await limitErrors(PeriodQueryDto, day)).toEqual([]);
    expect(
      await limitErrors(PeriodQueryDto, { ...day, to: '2026-12-11' }),
    ).toEqual(['limit must not be greater than 100']);
  });

  it('lets a folder list take 1000, the whole library 100', async () => {
    const folderId = '6f1c2a52-6f2e-4a4c-9a1b-0f6c8a2d1e11';
    expect(
      await limitErrors(FileListQueryDto, { folderId, limit: '1000' }),
    ).toEqual([]);
    expect(await limitErrors(FileListQueryDto, { limit: '1000' })).toEqual([
      'limit must not be greater than 100',
    ]);
  });

  it('still refuses a limit below 1', async () => {
    expect(await limitErrors(ContactQueryDto, { limit: '0' })).toHaveLength(1);
  });
});
