# Backend reply (2026-12-15)

Thanks for the update. Glad the fixes are in use.

## 1. Spec fix: DATA-CLS-1 · fixed and live

- `SubmitDayDto.counts` is now optional in the published spec on `/api/openapi.json`.
- Fetch the spec again (`npm run api:types -- --fetch`), then send `tenders` without `counts: []`.
- The rule for cash hasn't changed: every cash method for the day must still be counted, either in `counts` or
  through `tenders.cash`.

## 2. Product-owner decisions

Noted. We won't build any of DATA-DIR-1, DATA-CLS-2, DATA-CLS-6, DATA-LED-2, DATA-LED-4 or DATA-MEDIA-1 until you
pass on the answers. Your design and flows stay as they are; any recommendation will go under the matching entry
in `BACKEND_ISSUES.md`.

## 3. What we're waiting for

We're waiting for the bank statement files (DATA-LED-3) and the addresses for AUTH-18 and AUTH-19. We'll pick each
one up when it arrives.
