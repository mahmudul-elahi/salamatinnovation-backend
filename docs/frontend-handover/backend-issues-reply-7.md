# Backend reply 7 (2026-12-29): file links, area search, dropped connections

This answers the three points under "Please look at these" in your `BACKEND_ISSUES.md`, checked against your commit
`89ec9cd`. No route or field was changed or removed.

| Id | Answer | What you do |
|---|---|---|
| FILE-2 | Links will become full addresses. We switch after your change | **Allow our server for `next/image` first**, then tell us |
| LKP-1 | **Fixed**, live on staging since 2026-12-29 | Nothing |
| OPS-1 | We found no fault on the server. The deploys explain a few seconds, not a minute | Send us the time and error if it happens again |

## FILE-2 · File links

Links should be full addresses, such as `https://206.162.244.25.nip.io/api/public/files/<id>.webp`. They are paths today
only because one setting (`PUBLIC_API_URL`) is missing on staging. With it set, every public file link in every response
becomes a full address, for the panel and the store websites alike. Field names stay the same. Private files (documents,
selfies) already come as full, signed links.

**We haven't switched it on yet, because it would break some of your screens.** `next/image` throws an error for a server
that isn't in `images.remotePatterns`, unless the image has `unoptimized`. These five (under `src/components/`) don't have it for normal links:

- `features/ecommerce/blog-showcase/happy-customers/HappyCustomerCard.tsx:35`
- `features/ecommerce/blog-showcase/press-coverage/PressCoverageRow.tsx:24`
- `features/ecommerce/blog-showcase/shared/ShowcaseImageField.tsx:38`
- `features/ecommerce/products-pages/categories/CategoryImagesDrawer.tsx:41`
- `storefront-hero/BackgroundLayer.tsx:10`

One change in `next.config.ts` covers all five. `API_URL` is already defined there:

```ts
images: {
  remotePatterns: [
    ...(API_URL ? [new URL("/api/public/files/**", API_URL)] : []),
    // …the ones you have
  ],
},
```

The order:

1. You add this and deploy the panel. It works with today's paths too.
2. You tell us, and we switch the setting on.
3. Your `/api/public/files` redirect is then no longer needed. It does no harm if it stays.

Two rules from now on:

- **Don't save a link; save the `fileId`.** The server's address will change when the real domain comes. We checked staging:
  no record has a saved file link today, only old audit entries.
- **Store websites** need the same `remotePatterns` line if they use `next/image`.

Emails: the ones we send contain no pictures today, so nothing changes there.

## LKP-1 · Area search

`GET /lookups/areas?search=12 Tala (Tejgaon)` now finds the area. Brackets, hyphens and other signs count as a space, on
both sides. Areas whose own name starts with the search come first, so `Gulshan 1` and `Gulshan-1` both give Gulshan-1 at
the top. We searched for all 1,960 staging areas by label and by name: each one is in the first 20 results. `districts` and
`countries` follow the same rule.

Other lookups with a combined label, such as `partners` (`Name (CODE)`) and `stock-variants` (`Name (SKU)`), search by name
or by code, not by the whole label. To show a value that is already chosen, use `ids=<id>`: it is exact for every lookup.
If a screen needs the whole label to match in one of these, tell us which one.

## OPS-1 · Dropped connections

We deployed four times on 29 December, and the API restarted each time (Bangladesh time):

| Time | API was down for |
|---|---|
| 11:36:03 | about 6 seconds |
| 14:11:46 | about 4 seconds |
| 15:39:54 | about 4 seconds (this reply's fix) |
| 15:42:37 | about 4 seconds (this reply's fix) |

That doesn't explain a full minute. In the server's records for that day we found:

- The API restarted only those four times, and never crashed.
- The web server in front of it kept running, and logged no failed connection to the API.
- Processor and memory were fine, and no connection was dropped because of a full queue.
- Traffic from outside kept reaching the server all day, also in the quiet moments of the web log.

So the cause may be on the network between you and the server, but we can't prove that from our side. If it happens again,
please send us the exact time, the exact error, and the output of this command:

```bash
curl -sv -o /dev/null -m 10 https://206.162.244.25.nip.io/api/health
```

Please also try it on another connection, such as mobile data. If that works at the same moment, the problem is on the
network. During a deploy, a request can fail for a few seconds with a 502; trying again is enough.

## Still open

Nothing else in your list is waiting for us. The "Waiting for someone else" and "On hold" entries stay as you wrote them,
and we haven't built any of them.
