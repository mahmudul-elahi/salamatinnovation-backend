-- Step 06: NID and TIN are now stored encrypted, and the audit log keeps
-- only their last four digits ("••••6789"). Entries written before that held
-- the full numbers; mask them the same way. No schema change.
UPDATE "audit_logs" AS a
SET "changes" = (
  SELECT jsonb_agg(
    CASE
      WHEN c->>'field' IN ('nidNo', 'tinNo') THEN jsonb_build_object(
        'field', c->>'field',
        'oldValue', CASE WHEN c->>'oldValue' IS NULL THEN NULL
                         ELSE '••••' || right(c->>'oldValue', 4) END,
        'newValue', CASE WHEN c->>'newValue' IS NULL THEN NULL
                         ELSE '••••' || right(c->>'newValue', 4) END
      )
      ELSE c
    END
    ORDER BY ordinality
  )
  FROM jsonb_array_elements(a."changes") WITH ORDINALITY AS t(c, ordinality)
)
WHERE a."entityType" = 'Employee'
  AND jsonb_typeof(a."changes") = 'array'
  AND jsonb_array_length(a."changes") > 0
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(a."changes") AS e(c)
    WHERE e.c->>'field' IN ('nidNo', 'tinNo')
      AND left(coalesce(e.c->>'newValue', e.c->>'oldValue', ''), 4) <> '••••'
  );
