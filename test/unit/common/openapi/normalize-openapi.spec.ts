import { describe, expect, it } from 'vitest';
import type { OpenAPIObject } from '@nestjs/swagger';
import { normalizeOpenApi } from '../../../../src/common/openapi/normalize-openapi.js';

const ref = { $ref: '#/components/schemas/RefDto' };

function doc(properties: Record<string, unknown>): OpenAPIObject {
  return {
    openapi: '3.0.0',
    info: { title: 't', version: '1' },
    paths: {},
    components: { schemas: { ContactDto: { type: 'object', properties } } },
  } as OpenAPIObject;
}

describe('normalizeOpenApi', () => {
  it('drops the bare object type beside a nullable $ref', () => {
    const out = normalizeOpenApi(
      doc({ country: { type: 'object', nullable: true, allOf: [ref] } }),
    );
    expect(out.components!.schemas!.ContactDto).toEqual({
      type: 'object',
      properties: { country: { nullable: true, allOf: [ref] } },
    });
  });

  it('reaches array items', () => {
    const out = normalizeOpenApi(
      doc({
        items: { type: 'array', items: { type: 'object', allOf: [ref] } },
      }),
    );
    expect(out.components!.schemas!.ContactDto).toMatchObject({
      properties: { items: { type: 'array', items: { allOf: [ref] } } },
    });
  });

  it('keeps object types that describe their own shape', () => {
    const own = {
      type: 'object',
      allOf: [ref],
      properties: { extra: { type: 'string' } },
    };
    const map = { type: 'object', additionalProperties: { type: 'number' } };
    const out = normalizeOpenApi(doc({ own, map }));
    expect(out.components!.schemas!.ContactDto).toEqual({
      type: 'object',
      properties: { own, map },
    });
  });
});
