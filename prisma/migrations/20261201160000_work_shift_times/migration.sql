-- Work shifts get their working hours (wall-clock times at the branch).

-- AlterTable: nullable first, so existing shifts can be backfilled.
ALTER TABLE "work_shifts" ADD COLUMN "startTime" TIME(0),
ADD COLUMN "endTime" TIME(0);

-- Data: shifts whose description holds the hours as "HH:MM - HH:MM" keep them.
UPDATE "work_shifts"
SET "startTime" = CAST(SUBSTRING("description" FROM '^\s*(\d{2}:\d{2})\s*-\s*\d{2}:\d{2}\s*$') AS TIME),
    "endTime"   = CAST(SUBSTRING("description" FROM '^\s*\d{2}:\d{2}\s*-\s*(\d{2}:\d{2})\s*$') AS TIME)
WHERE "description" ~ '^\s*([01]\d|2[0-3]):[0-5]\d\s*-\s*([01]\d|2[0-3]):[0-5]\d\s*$';

-- Data: any other shift gets 09:00-17:00 as a placeholder, to be corrected
-- through PATCH /api/work-shifts/:id.
UPDATE "work_shifts"
SET "startTime" = '09:00', "endTime" = '17:00'
WHERE "startTime" IS NULL;

ALTER TABLE "work_shifts" ALTER COLUMN "startTime" SET NOT NULL,
ALTER COLUMN "endTime" SET NOT NULL;
