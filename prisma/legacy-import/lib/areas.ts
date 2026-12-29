/**
 * Laravel had these areas twice in one district ("Gulshan-1" and
 * "Gulshan 1"); the second of each was merged into the first: [old, kept].
 */
const MERGED_AREAS = new Map([
  [1682, 1691],
  [424, 291],
  [1496, 1482],
  [1176, 1168],
  [1376, 1358],
  [432, 155],
  [435, 1],
  [1202, 1160],
  [576, 40],
  [1186, 1177],
  [484, 485],
  [545, 579],
  [205, 94],
  [391, 197],
  [1002, 996],
  [577, 193],
  [210, 91],
]);

/** The area a Laravel area id stands for now. */
export function areaIdOf(
  id: number | string | null | undefined,
): number | null {
  if (!id) return null;
  return MERGED_AREAS.get(Number(id)) ?? Number(id);
}
