import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { toOrderBy } from '../../../../src/common/pagination/order-by.js';

const FIELDS = ['name', 'createdAt'] as const;

describe('toOrderBy', () => {
  it('uses an allowed field and the requested order', () => {
    expect(
      toOrderBy({ sortBy: 'name', sortOrder: 'asc' }, FIELDS, 'createdAt'),
    ).toEqual({ name: 'asc' });
  });

  it('falls back to the default field, newest first', () => {
    expect(toOrderBy({}, FIELDS, 'createdAt')).toEqual({ createdAt: 'desc' });
  });

  it('rejects fields the endpoint does not allow', () => {
    expect(() =>
      toOrderBy({ sortBy: 'password' }, FIELDS, 'createdAt'),
    ).toThrow(BadRequestException);
  });
});
