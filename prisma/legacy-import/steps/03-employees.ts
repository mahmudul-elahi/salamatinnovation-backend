import {
  AddressKind,
  Gender,
  JobHistoryType,
  type Prisma,
  Weekday,
  WorkShiftType,
} from '@prisma/client';
import { normalizePhone } from '../../../src/common/validation/phone.js';
import { sealIdNumbers } from '../../seeds/seal-id-numbers.seed.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';

interface Dated {
  employee_id: number;
  start_date: Date | null;
  end_date: Date | null;
}

/** "11:00" → a TIME value. */
const time = (hhmm: string | null): Date | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '');
  return m ? new Date(Date.UTC(1970, 0, 1, +m[1]!, +m[2]!)) : null;
};

/** "1h 30m", "45m", "1h" → minutes. */
const minutes = (duration: string | null): number => {
  const h = /(\d+)\s*h/.exec(duration ?? '')?.[1];
  const m = /(\d+)\s*m/.exec(duration ?? '')?.[1];
  return Number(h ?? 0) * 60 + Number(m ?? 0);
};

const WEEKDAYS = new Set<string>(Object.values(Weekday));

/** The open row, else the one that started last. */
const current = <T extends Dated>(rows: T[]): T | undefined =>
  rows.find((r) => !r.end_date) ??
  [...rows].sort(
    (a, b) => (b.start_date?.getTime() ?? 0) - (a.start_date?.getTime() ?? 0),
  )[0];

/**
 * Departments, designations, statuses, shifts and breaks, then each
 * employee with personal details, addresses, emergency contacts and dated
 * job history (step 05 and 06 import rules). Employee numbers stay the
 * same: EMP-3353 is employee 3353.
 */
export const employeesStep: ImportStep = {
  name: 'employees',
  description: 'org units, shifts, employees and their history',
  async run(ctx) {
    await orgUnits(ctx);
    await shifts(ctx);
    await employees(ctx);
    // NID and TIN are kept encrypted.
    await sealIdNumbers(ctx.prisma);
  },
};

async function orgUnits({ prisma, legacy, ids, report }: ImportContext) {
  for (const d of await legacy.rows<{ id: number; name: string }>(
    'SELECT * FROM departments ORDER BY id',
  )) {
    if (await ids.get('departments', d.id)) continue;
    const name = text(d.name, 100)!;
    const row =
      (await prisma.department.findUnique({ where: { name } })) ??
      (await prisma.department.create({ data: { name } }));
    await ids.set('departments', d.id, row.id);
    report.count('departments');
  }
  for (const d of await legacy.rows<{
    id: number;
    name: string;
    description: string | null;
  }>('SELECT * FROM designations ORDER BY id')) {
    if (await ids.get('designations', d.id)) continue;
    const name = text(d.name, 100)!;
    const row =
      (await prisma.designation.findUnique({ where: { name } })) ??
      (await prisma.designation.create({
        data: { name, description: text(d.description) },
      }));
    await ids.set('designations', d.id, row.id);
    report.count('designations');
  }
  for (const s of await legacy.rows<{ id: number; name: string }>(
    'SELECT * FROM employee_statuses ORDER BY id',
  )) {
    if (await ids.get('employee_statuses', s.id)) continue;
    const label = text(s.name, 50)!;
    const code = label.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    // Permanent and Probation exist already (seed).
    const row =
      (await prisma.employeeStatus.findFirst({
        where: { OR: [{ label }, { code }] },
      })) ?? (await prisma.employeeStatus.create({ data: { label, code } }));
    await ids.set('employee_statuses', s.id, row.id);
    report.count('employee statuses');
  }
}

async function shifts({ prisma, legacy, ids, report }: ImportContext) {
  for (const b of await legacy.rows<{
    id: number;
    name: string;
    duration: string;
  }>('SELECT * FROM break_times ORDER BY id')) {
    if (await ids.get('break_times', b.id)) continue;
    const name = text(b.name, 100)!;
    const row =
      (await prisma.breakTime.findUnique({ where: { name } })) ??
      (await prisma.breakTime.create({
        data: { name, durationMinutes: minutes(b.duration) },
      }));
    await ids.set('break_times', b.id, row.id);
    report.count('break times');
  }
  for (const s of await legacy.rows<{
    id: number;
    shift_name: string;
    working_shift_type: string;
    start_time: string | null;
    end_time: string | null;
    weekend_days: unknown;
  }>('SELECT * FROM work_shifts ORDER BY id')) {
    if (await ids.get('work_shifts', s.id)) continue;
    const name = text(s.shift_name, 100)!;
    const days = (
      Array.isArray(s.weekend_days)
        ? s.weekend_days
        : JSON.parse(String(s.weekend_days ?? '[]'))
    ) as string[];
    const weekendDays = days
      .map((d) => d.toUpperCase())
      .filter((d): d is Weekday => WEEKDAYS.has(d));
    if (s.working_shift_type !== 'regular') {
      report.problem(
        'Scheduled shift: set its days by hand',
        `${name} (${s.working_shift_type})`,
      );
    }
    const row =
      (await prisma.workShift.findUnique({ where: { name } })) ??
      (await prisma.workShift.create({
        data: {
          name,
          type:
            s.working_shift_type === 'regular'
              ? WorkShiftType.REGULAR
              : WorkShiftType.SCHEDULED,
          startTime: time(s.start_time),
          endTime: time(s.end_time),
          weekendDays,
        },
      }));
    await ids.set('work_shifts', s.id, row.id);
    report.count('work shifts');
  }
  for (const l of await legacy.rows<{
    work_shift_id: number;
    break_time_id: number;
  }>('SELECT * FROM work_shift_break_time')) {
    const workShiftId = await ids.get('work_shifts', l.work_shift_id);
    const breakTimeId = await ids.get('break_times', l.break_time_id);
    if (workShiftId && breakTimeId) {
      await prisma.workShiftBreak.createMany({
        data: [{ workShiftId, breakTimeId }],
        skipDuplicates: true,
      });
    }
  }
  for (const l of await legacy.rows<{
    work_shift_id: number;
    department_id: number;
  }>('SELECT * FROM work_shift_department')) {
    const workShiftId = await ids.get('work_shifts', l.work_shift_id);
    const departmentId = await ids.get('departments', l.department_id);
    if (workShiftId && departmentId) {
      await prisma.departmentWorkShift.createMany({
        data: [{ workShiftId, departmentId }],
        skipDuplicates: true,
      });
    }
  }
}

interface Profile {
  id: number;
  user_id: number;
  employee_id: string | null;
  gender: string | null;
  joining_date: Date | null;
  phone_country: string | null;
  married_status: string | null;
  religion: string | null;
  date_of_birth: Date | null;
  place_of_birth: string | null;
  tin_no: string | null;
  nid_no: string | null;
  blood_type: string | null;
  created_at: Date | null;
}

async function employees({ prisma, legacy, ids, report }: ImportContext) {
  const byEmployee = async <T extends Dated>(
    table: string,
    columns: string,
  ) => {
    const map = new Map<number, T[]>();
    for (const r of await legacy.rows<T>(
      `SELECT employee_id, start_date, end_date, ${columns} FROM ${table} ORDER BY start_date, id`,
    )) {
      map.set(r.employee_id, [...(map.get(r.employee_id) ?? []), r]);
    }
    return map;
  };
  type Dep = Dated & { department_id: number };
  type Des = Dated & { designation_id: number };
  type Sta = Dated & { employee_status_id: number };
  type Sal = Dated & { amount: string };
  const deps = await byEmployee<Dep>('employee_departments', 'department_id');
  const dess = await byEmployee<Des>('employee_designations', 'designation_id');
  const stas = await byEmployee<Sta>('employee_status', 'employee_status_id');
  const sals = await byEmployee<Sal>('employee_salaries', 'amount');
  const shiftOf = new Map<number, number>();
  for (const r of await legacy.rows<{ user_id: number; work_shift_id: number }>(
    'SELECT * FROM work_shift_user ORDER BY work_shift_id',
  )) {
    if (shiftOf.has(r.user_id)) {
      report.problem('Several shifts: kept the first', `user ${r.user_id}`);
    } else shiftOf.set(r.user_id, r.work_shift_id);
  }
  const contactsOf = new Map<number, Record<string, string>>();
  for (const r of await legacy.rows<{
    user_id: number;
    key: string;
    value: string | null;
  }>('SELECT user_id, `key`, value FROM employee_contacts')) {
    const v = text(r.value);
    if (!v) continue;
    contactsOf.set(r.user_id, {
      ...(contactsOf.get(r.user_id) ?? {}),
      [r.key]: v,
    });
  }

  const names = async (entity: string, legacyId: number | undefined) =>
    legacyId === undefined ? null : ids.get(entity, legacyId);

  let highestNo = 0;
  for (const p of await legacy.rows<Profile>(
    'SELECT * FROM employee_profiles ORDER BY id',
  )) {
    const userId = await ids.get('users', p.user_id);
    if (!userId) {
      report.problem(
        'Employee profile of a user not imported',
        `user ${p.user_id}`,
      );
      continue;
    }
    if (await prisma.employee.findUnique({ where: { userId } })) {
      report.count('employees (already imported)');
      continue;
    }
    const uid = p.user_id;
    const dep = current(deps.get(uid) ?? []);
    const des = current(dess.get(uid) ?? []);
    const sta = current(stas.get(uid) ?? []);
    const sal = current(sals.get(uid) ?? []);
    const departmentId = await names('departments', dep?.department_id);
    const designationId = await names('designations', des?.designation_id);
    const statusId = await names('employee_statuses', sta?.employee_status_id);
    if (!departmentId || !designationId || !statusId) {
      report.problem(
        'Employee without department, designation or status: not imported',
        `user ${uid}`,
      );
      continue;
    }
    const employeeNo = Number(/\d+/.exec(p.employee_id ?? '')?.[0] ?? NaN);
    const workShiftId = await names('work_shifts', shiftOf.get(uid));
    const blood = text(p.blood_type)?.toUpperCase();
    const gender = text(p.gender)?.toUpperCase();

    const history: Prisma.EmployeeJobHistoryCreateWithoutEmployeeInput[] = [];
    const add = async (
      type: JobHistoryType,
      rows: Dated[],
      ref: (r: Dated) => Promise<{ refId?: string | null; amount?: string }>,
    ) => {
      for (const r of rows) {
        const startDate = date(r.start_date) ?? date(p.joining_date);
        if (!startDate) continue;
        history.push({
          type,
          startDate,
          endDate: date(r.end_date),
          ...(await ref(r)),
        });
      }
    };
    await add(JobHistoryType.DEPARTMENT, deps.get(uid) ?? [], async (r) => ({
      refId: await ids.get('departments', (r as Dep).department_id),
    }));
    await add(JobHistoryType.DESIGNATION, dess.get(uid) ?? [], async (r) => ({
      refId: await ids.get('designations', (r as Des).designation_id),
    }));
    await add(JobHistoryType.STATUS, stas.get(uid) ?? [], async (r) => ({
      refId: await ids.get('employee_statuses', (r as Sta).employee_status_id),
    }));
    await add(JobHistoryType.SALARY, sals.get(uid) ?? [], async (r) => ({
      amount: (r as Sal).amount,
    }));

    const c = contactsOf.get(uid) ?? {};
    const contacts: Prisma.EmployeeContactCreateWithoutEmployeeInput[] = [];
    if (c.contact_name) {
      contacts.push({ name: c.contact_name, email: c.contact_email ?? null });
    }
    if (c.emergency_name) {
      const phone = c.emergency_phone
        ? normalizePhone(c.emergency_phone)
        : null;
      if (c.emergency_phone && !phone) {
        report.problem(
          'Emergency phone not a valid number',
          `user ${uid}: ${c.emergency_phone}`,
        );
      }
      contacts.push({
        name: c.emergency_name,
        relation: c.emergency_relation ?? null,
        phone,
        email: c.emergency_email ?? null,
      });
    }
    const addresses: Prisma.EmployeeAddressCreateWithoutEmployeeInput[] = [];
    for (const [prefix, kind] of [
      ['residential', AddressKind.PRESENT],
      ['permanent', AddressKind.PERMANENT],
    ] as const) {
      const address = c[`${prefix}_address`];
      if (!address) continue;
      addresses.push({
        kind,
        address,
        area: c[`${prefix}_thana`] ?? null,
        district: c[`${prefix}_district`] ?? null,
        country: c[`${prefix}_country`] ?? null,
        postalCode: c[`${prefix}_postal_code`] ?? null,
      });
    }

    const joiningDate =
      date(p.joining_date) ?? history[0]?.startDate ?? date(p.created_at)!;
    await prisma.employee.create({
      data: {
        user: { connect: { id: userId } },
        ...(Number.isInteger(employeeNo) && { employeeNo }),
        gender:
          gender === 'FEMALE'
            ? Gender.FEMALE
            : gender === 'MALE'
              ? Gender.MALE
              : Gender.OTHER,
        status: { connect: { id: statusId } },
        department: { connect: { id: departmentId } },
        designation: { connect: { id: designationId } },
        ...(workShiftId && { workShift: { connect: { id: workShiftId } } }),
        joiningDate: joiningDate as Date,
        salary: sal?.amount ?? null,
        personal: {
          create: {
            dateOfBirth: date(p.date_of_birth),
            placeOfBirth: text(p.place_of_birth, 255),
            maritalStatus: text(p.married_status, 50),
            religion: text(p.religion, 50),
            bloodGroup: blood && /^(A|B|O|AB)[+-]$/.test(blood) ? blood : null,
            nidNo: text(p.nid_no),
            tinNo: text(p.tin_no),
            phoneCountry: text(p.phone_country),
          },
        },
        jobHistory: { create: history },
        contacts: { create: contacts },
        addresses: { create: addresses },
        createdAt: date(p.created_at) ?? undefined,
      },
    });
    if (Number.isInteger(employeeNo))
      highestNo = Math.max(highestNo, employeeNo);
    report.count('employees');
  }
  // New employees continue after the highest imported number.
  if (highestNo > 0) {
    await prisma.$executeRawUnsafe(
      `SELECT setval(pg_get_serial_sequence('employees', 'employeeNo'), GREATEST(${highestNo}, (SELECT COALESCE(MAX("employeeNo"), 1) FROM employees)))`,
    );
  }
}
