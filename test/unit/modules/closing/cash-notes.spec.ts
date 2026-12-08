import { describe, expect, it } from 'vitest';
import {
  notesProblem,
  notesTotal,
} from '../../../../src/modules/closing/cash-notes.js';

describe('cash notes', () => {
  it('adds up', () => {
    expect(notesTotal({ '1000': 3, '50': 1, '2': 4, '1': 0 }).toFixed(2)).toBe(
      '3058.00',
    );
    expect(notesTotal({}).toFixed(2)).toBe('0.00');
  });

  it('refuses other notes and odd counts', () => {
    expect(notesProblem({ '1000': 3, '1': 0 })).toBeNull();
    expect(notesProblem({ '25': 1 })).toMatch(/25 is not a note/);
    for (const count of [-1, 1.5, '3', null]) {
      expect(notesProblem({ '500': count })).toMatch(/whole number/);
    }
  });
});
