import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import {
  PaginationDto,
  ShopPaginationDto,
} from '../../../../src/common/pagination/pagination.dto.js';
import { PeriodQueryDto } from '../../../../src/modules/accounting/dto/common.dto.js';
import { ContactQueryDto } from '../../../../src/modules/contacts/dto/contact.dto.js';
import { FileListQueryDto } from '../../../../src/modules/files/dto/file.dto.js';
import { StorePageQueryDto } from '../../../../src/modules/storefront/content.dto.js';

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
  it.each([PaginationDto, ContactQueryDto, PeriodQueryDto, FileListQueryDto])(
    'lets a staff list take 1000, whatever else is asked (%o)',
    async (type) => {
      expect(await limitErrors(type, { limit: '1000' })).toEqual([]);
      expect(await limitErrors(type, { limit: '1001' })).toEqual([
        'limit must not be greater than 1000',
      ]);
    },
  );

  it.each([ShopPaginationDto, StorePageQueryDto])(
    'keeps 100 on the storefront (%o)',
    async (type) => {
      expect(await limitErrors(type, { limit: '100' })).toEqual([]);
      expect(await limitErrors(type, { limit: '101' })).toHaveLength(1);
    },
  );

  it('still refuses a limit below 1', async () => {
    expect(await limitErrors(ContactQueryDto, { limit: '0' })).toHaveLength(1);
  });
});
