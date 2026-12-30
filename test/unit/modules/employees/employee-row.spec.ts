import { describe, expect, it } from 'vitest';
import {
  employeeLabel,
  formatEmployeeCode,
  parseEmployeeCode,
  snapshotEmployee,
  toEmployeeDto,
} from '../../../../src/modules/employees/employee-row.js';
import { makeEmployeeRow } from '../../../helpers/employee-fixtures.js';

describe('employee codes', () => {
  it('formats with at least four digits', () => {
    expect(formatEmployeeCode(7)).toBe('EMP-0007');
    expect(formatEmployeeCode(12345)).toBe('EMP-12345');
  });

  it('parses the forms people type', () => {
    expect(parseEmployeeCode('EMP-0042')).toBe(42);
    expect(parseEmployeeCode('emp42')).toBe(42);
    expect(parseEmployeeCode(' 42 ')).toBe(42);
    expect(parseEmployeeCode('Nusrat')).toBeNull();
    expect(parseEmployeeCode('EMP-')).toBeNull();
  });
});

describe('toEmployeeDto', () => {
  it('shows salary only when allowed', () => {
    const row = makeEmployeeRow();
    expect(
      toEmployeeDto(row, {
        showSalary: true,
        photoUrl: null,
        photoThumbUrl: null,
      }),
    ).toMatchObject({
      code: 'EMP-0007',
      salary: '22000.00',
      workShift: { startTime: '08:00', endTime: '16:00' },
    });
    expect(
      toEmployeeDto(row, {
        showSalary: false,
        photoUrl: null,
        photoThumbUrl: null,
      }).salary,
    ).toBeNull();
  });

  it('reports an unset salary as null', () => {
    expect(
      toEmployeeDto(makeEmployeeRow({ salary: null }), {
        showSalary: true,
        photoUrl: null,
        photoThumbUrl: null,
      }).salary,
    ).toBeNull();
  });
});

describe('history snapshots', () => {
  it('records readable values, branches sorted', () => {
    expect(snapshotEmployee(makeEmployeeRow())).toMatchObject({
      role: 'Cashier',
      status: 'Probation',
      workShift: 'Morning (08:00-16:00)',
      salary: '22000.00',
      accountStatus: 'Active',
      branches: 'DHN-01, GUL-01',
      photo: null,
    });
    expect(
      snapshotEmployee(makeEmployeeRow({ photoFileId: 'file-abc' })).photo,
    ).toBe('file-abc');
  });

  it('says which days off, and since when', () => {
    const shown = (followsShift: boolean, weekendDays: string[]) => {
      const row = makeEmployeeRow({
        daysOff: [
          {
            startDate: new Date('2026-12-01T00:00:00Z'),
            followsShift,
            weekendDays,
          },
        ] as never,
      });
      const { weekendDays: days, weekendDaysSince } = toEmployeeDto(row, {
        showSalary: false,
        photoUrl: null,
        photoThumbUrl: null,
      });
      return [snapshotEmployee(row).weekendDays, days, weekendDaysSince];
    };
    const since = '2026-12-01';
    expect(shown(false, ['FRIDAY', 'MONDAY'])).toEqual([
      `MONDAY, FRIDAY (from ${since})`,
      ['MONDAY', 'FRIDAY'],
      since,
    ]);
    expect(shown(false, [])).toEqual([`None (from ${since})`, [], since]);
    expect(shown(true, [])).toEqual([
      `As the shift (from ${since})`,
      null,
      since,
    ]);
    expect(snapshotEmployee(makeEmployeeRow()).weekendDays).toBeNull();
  });

  it('names the employee by code and name', () => {
    expect(employeeLabel(makeEmployeeRow())).toBe('EMP-0007 Nusrat Jahan');
  });
});
