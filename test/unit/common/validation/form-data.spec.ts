import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import {
  FormArray,
  FormBoolean,
  FormNullable,
} from '../../../../src/common/validation/form-data.js';

class Form {
  @FormBoolean() flag?: unknown;
  @FormArray() list?: unknown;
  @FormNullable() note?: unknown;
}

const parse = (body: Record<string, unknown>) => plainToInstance(Form, body);

describe('form-data transforms', () => {
  it('reads booleans from text, leaving real booleans and junk as they are', () => {
    expect(parse({ flag: 'true' }).flag).toBe(true);
    expect(parse({ flag: 'false' }).flag).toBe(false);
    expect(parse({ flag: false }).flag).toBe(false);
    expect(parse({ flag: 'yes' }).flag).toBe('yes');
  });

  it('reads lists from repeated fields, one value, JSON or an empty field', () => {
    expect(parse({ list: ['a', 'b'] }).list).toEqual(['a', 'b']);
    expect(parse({ list: 'a' }).list).toEqual(['a']);
    expect(parse({ list: '["a","b"]' }).list).toEqual(['a', 'b']);
    expect(parse({ list: '' }).list).toEqual([]);
    // Broken JSON stays a string, so validation reports it.
    expect(parse({ list: '["a"' }).list).toBe('["a"');
  });

  it('treats an empty field as null and trims text', () => {
    expect(parse({ note: '' }).note).toBeNull();
    expect(parse({ note: '  hi ' }).note).toBe('hi');
    expect(parse({ note: null }).note).toBeNull();
  });
});
