import { describe, expect, it } from 'vitest';
import { joinAddress } from '../../../../src/modules/geo/address.js';

// Ported from Laravel tests/Unit/Helpers/General/AddressHelperTest.php.
describe('joinAddress', () => {
  it('joins street then picked parts, skipping empty ones', () => {
    expect(
      joinAddress('House 6D, Road 7B', [
        'Uttara',
        null,
        '',
        'Dhaka',
        '1230',
        'Bangladesh',
      ]),
    ).toBe('House 6D, Road 7B, Uttara, Dhaka, 1230, Bangladesh');
  });

  it('skips picked parts the typed street already mentions', () => {
    expect(
      joinAddress('Shop C-39/B, Mirpur 1, dhaka-1216', [
        'Mirpur 1',
        'Dhaka',
        '1216',
      ]),
    ).toBe('Shop C-39/B, Mirpur 1, dhaka-1216');
  });

  it('keeps a picked part that only appears inside a longer word of the street', () => {
    expect(joinAddress('Rampura Bridge', ['Ram'])).toBe('Rampura Bridge, Ram');
  });

  it('keeps a district even when the area name contains it', () => {
    expect(
      joinAddress(null, ['Gazipur Sadar', 'Joydebpur', 'Gazipur', '1703']),
    ).toBe('Gazipur Sadar, Joydebpur, Gazipur, 1703');
  });

  it('skips a picked part identical to one already added', () => {
    expect(joinAddress(null, ['Savar', 'savar', 'Dhaka'])).toBe('Savar, Dhaka');
  });

  it('handles a hyphen in a picked part', () => {
    expect(joinAddress('Road 2, Gulshan-2', ['Gulshan-2', 'Dhaka'])).toBe(
      'Road 2, Gulshan-2, Dhaka',
    );
  });

  it('trims spaces and commas around parts', () => {
    expect(joinAddress(' Road 2, ', [' ,Banani, '])).toBe('Road 2, Banani');
  });
});
