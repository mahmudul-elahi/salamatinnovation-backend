# Step 27: Storefront content (CMS), recruitment, search index, cache refresh

**Status:** ✅ Done (2026-12-08) · **Depends on:** 12, 08, 25

## What exists
- `src/modules/cms/`: one definition per kind of content (`definitions.ts`) with shared routes, plus reviews, applicants, contact messages and the website refresh (`refresh/`).
- `src/modules/storefront/`: `catalogue/` (products, search, categories, brands), `site-content.service.ts`, customers' reviews and photo, devices on their dashboard.
- `prisma/schema/cms.prisma`, migration `20261215100000_website_content`.
- See the README sections "Website content" and "Storefront API". The design below is the original plan; where they differ, the code and this part are right.

## Decisions
Different from Laravel or the plan:
- **No Meilisearch.** The API searches its own list of products in memory, forgiving typing mistakes, always with current prices and stock. So there is no index to keep in step, no reindex route and no second server.
- **No outbox table.** Every audited change passes one listener, which queues the refresh in Redis (retried 6 times). The few seconds between saving and queueing are not covered; the next change refreshes the page.
- **A customer's review can't be rewritten by staff**: approve, hide, reply or delete. The frontend's "set the rating of many reviews" is not built, because changing real customers' stars misleads buyers. Reviews staff type in can be changed, and never show as a verified buyer.
- **A changed review waits for approval again.** One review per item bought, at most 4 photos.
- **News and "blogs" are one list** (`news:*`); a store's own posts have its `storefrontId`.
- **Page blocks are one JSON tree on the page**, saved whole. Links that run scripts are refused.
- **FAQs hold both languages** in one row. FAQ view counts are dropped. Blog views are a number, not a row per visit.
- **Toggles and status routes** are the normal `PATCH`.
- **`entry_jobs`, `job_applications` and `news_and_faqs` are dropped**: not in the live database. `DELETE response-cache` too: there is no such cache.
- **New:** contact messages have a screen's worth of routes (`contact_messages:*`).
- **Happy customers and press** use `blog_posts:*`, **vlogs** `news:*`.

Not built here: page SEO, sitemap and robots (32), the hero campaign studio (33).

## Goal
Everything staff edit for the storefront website: shop pages and the block page builder, sliders, popups, reels, reviews, FAQs, news/blogs, blog posts, team, outlets, careers and job applicants. Also keeping the storefront's search index and cached pages up to date.

## Laravel code to read
- Pages: `Pos/Page/{PageController, PageBlockController, TekzoPageController}.php`. `pages` (`title, slug, description, tags, tenant_id, primary_logo, secondary_logo, shop_banner, info_banner`) is one page per shop/online store. `page_blocks` (`tenant_id, page_id, parent_id, type, props (JSON), position, is_active`) is a nested block tree. Routes: `ecommerce/pages*`, `pages/{page}/blocks` (GET/POST: save the tree), `all-pages`, `all-pages/{page}/update`, `tekzo-pages*` (pages for the online-store tenants), public `GET /api/app/public/pages/{tenantSlug}/{pageSlug}/blocks`
- Sliders: `Ecommerce/Slider/SliderController.php` (`image, heading, button_type, banner_feature, paragraph, short_para, url, numbering, status, is_active, tenant_id`; `status-update`); popups (`PopupDialogController`: `name, image, mobile_image, url, status`); reels (`ReelsVideoController`: `product_id, video_link, status`)
- Reviews: `Ecommerce/Review/ReviewController.php` (`product_id, contact_id, order_detail_id, rating, comment, status, is_admin_review, customer_name`), `Filters/Ecommerce/Review/ReviewFilter.php`
- FAQs: `Ecommerce/Faq/{FaqController, FaqCategoryController}.php` (`faqs`: `tenant_id, faq_category_id, lang, group_id, question, answer, order, status, views`; categories `name, slug, order, status`; `faq-categories-active`)
- News/blogs: `Pos/News/NewsController.php` and `Pos/News/BlogController.php` (both on `news`: `heading, name, slug, image, description, status`); blog posts: `Pos/Blog/{BlogPostController, BlogCategoryController, BlogTagController}.php` (`blog_posts`: `category_id, author_id, title, slug, excerpt, content, thumbnail, banner, reading_time, is_featured, is_trending, is_popular, is_pinned, pinned_position, is_published, published_at, meta_*`; `blog_post_tags`, `blog_post_views`; `pinned`, `pinned-order`, `toggle/{field}`)
- Team: `OurTeamController` (`name, about, designation, profile_photo, tenant_id`); outlets: `Ecommerce/Outlet/OutletController.php` (`name, slug, description, phone, email, address, country_id, new_district_id, area_id, google_map_url, image, opens, closes, close_day, status` + `outlet_images`), test `tests/Feature/OutletApiTest.php`
- Careers: `Ecommerce/Career/CareerController.php` (`careers`: `heading, slug, vacancies, type, salary, image, qualification, deadline, description, benefits, keywords, status`; `career_applies` = applicants; `careers/status/{career}`, `applicants`). Internal jobs: `Pos/EntryJobController.php` (`entry_jobs`) and `Pos/JobApplicationController.php` (`job_applications`) at `pos/entry-jobs*`, `pos/applicants*`. ⚠️ **`entry_jobs` and `job_applications` don't exist in the live database**, so these screens can't work today. Ask the owners whether they're needed; they look like a second copy of careers/applicants.
- Search index: `Services/Product/ProductSearchIndexService.php` (Meilisearch HTTP; **the document shape must equal the storefront's `Product::toSearchableArray()`**), `Jobs/Product/SyncProductSearchIndexJob.php`, `Console/Commands/SyncProductSearchIndexCommand.php` (every 10 min, products changed in the last 15 min), `Observers/ProductObserver.php`, `tests/Feature/ProductSearchIndexTest.php`, `SEARCH_INDEX_SERVER_CHECKLIST.md`
- Cache refresh: `Helpers/Traits/RevalidatesFrontendTrait.php`. After saving or deleting `NewCoupon, Seo, Page, Widget, BlogPost, News, Category, Brand, Outlet, Faq, ReelsVideo, Review, Offer, PopupDialog, Slider, Setting, PreOwned, GiftProduct`, it posts `{ secret, type, slug? }` to `FRONTEND_URL/api/revalidate` (5 s timeout). `ProductService::revalidate*` does the same for products.

## Laravel behaviour to match
- CRUD for every content type above, with their status toggles, ordering (FAQ order, slider numbering, pinned blog order), image uploads, and per-shop content where Laravel has `tenant_id`.
- The page builder: a nested block tree per page, saved in one request, served publicly by shop slug + page slug.
- After any change, the storefront page for that type/slug is refreshed.
- Products are pushed to Meilisearch when saved or deleted, with retries and the 10-minute catch-up.

## NestJS design
- One `cms` module with sub-controllers. Tables follow the Laravel fields (UUID ids, `fileId`s instead of paths, `branchId` instead of `tenant_id`). `PageBlock.props` stays `Json`, validated per `type` with Zod schemas shared with the frontend builder.
- ⭐ **Outbox** (`OutboxEvent` table, written in the same transaction as the change) plus one worker for both:
  - topic `search.product` → Meilisearch (official `meilisearch` client), same document shape. If Meilisearch is down, events stay pending, so no catch-up command is needed;
  - topic `storefront.revalidate` → `POST {FRONTEND_URL}/api/revalidate` with the secret (env `FRONTEND_URL`, `REVALIDATION_SECRET`), retried with backoff.
- `@nestjs/event-emitter` listeners turn `product.changed`, `cms.changed` and `seo.changed` events into outbox rows. Every model in the Laravel list above emits one.
- `POST /api/search/reindex` (all products, background job) for admins.
- ⭐ Reviews: moderation queue (pending/approved/hidden) + admin reply.

| Endpoint group | Permission | Laravel |
|---|---|---|
| `/api/cms/pages` CRUD, `GET/PUT /api/cms/pages/:id/blocks`, `GET /api/cms/branch-pages` + `PATCH /:id` | `pages:*` | `ecommerce/pages*`, `pages/{page}/blocks`, `all-pages*`, `tekzo-pages*` |
| `GET /api/public/pages/:branchSlug/:pageSlug/blocks` | public | `app/public/pages/{tenantSlug}/{pageSlug}/blocks` |
| `/api/cms/sliders` CRUD + `PATCH /:id/status` | `sliders:*` | `ecommerce/sliders*` |
| `/api/cms/popups`, `/api/cms/reels` CRUD | `popup_dialogs:*`, `reels_videos:*` | `popup-dialogs*`, `reels-videos*` |
| `/api/cms/reviews` CRUD (+ moderation) | `reviews:*` | `ecommerce/reviews*` |
| `/api/cms/faqs`, `/api/cms/faq-categories` CRUD, `GET /api/cms/faq-categories?active=true` | `faqs:*`, `faq_categories:*` | `faqs*`, `faq-categories*`, `faq-categories-active` |
| `/api/cms/news` CRUD (Laravel news + blogs) | `news:*`, `blogs:*` | `ecommerce/news*`, `ecommerce/blogs*` |
| `/api/cms/blog-posts` CRUD, `GET /pinned`, `PUT /pinned-order`, `PATCH /:id/toggle/:field` | `blog_posts:*` | `blog-posts*` |
| `/api/cms/blog-categories`, `/api/cms/blog-tags` CRUD | `blog_categories:*`, `blog_tags:*` | `blog-categories*`, `blog-tags*` |
| `/api/cms/team`, `/api/cms/outlets` CRUD | `our_teams:*`, `outlets:*` | `our-teams*`, `outlets*` |
| `/api/careers` CRUD + `PATCH /:id/status`, `GET /api/careers/applicants`, `GET /api/careers/applicants/:id` | `careers:*` | `careers*`, `careers/status/{career}`, `ecommerce/applicants*` |
| `/api/entry-jobs`, `/api/job-applications` (only if the owners confirm) | `careers:*` | `pos/entry-jobs*`, `pos/applicants*` |
| `POST /api/search/reindex` | `products:admin` | `products:sync-search-index` |

### From step 25 (online orders)
- Build the storefront routes listed under step 27 in [coverage/storefront-api.md](coverage/storefront-api.md), in `src/modules/storefront/`.
- Reviews are allowed for goods of completed orders. Contact tab `reviews` (`online_customers:read`).
- Customer profile picture, and "devices" on the customer dashboard.

### From step 26 (promotions, used devices)
- Refurbished products: `GET /refurbisheds` and `/refurbished-brands` are listed under this step in [coverage/storefront-api.md](coverage/storefront-api.md).
- Show the best public coupon on the product page. Prices come from `PricingService`, which includes running offers: an offer starting or ending changes prices without any product being saved, so search results must not keep old ones.

## Tests
- E2e: saving a slider writes a `storefront.revalidate` outbox row and the worker posts it (mock server); a product change produces a Meilisearch document identical to a fixture taken from `tekzo-api`; page blocks round-trip; the public blocks endpoint works without login.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] Sliders (simple ones here): the frontend replaced Laravel's simple sliders with the hero campaign studio, now step 33.
- [x] **New** `ecommerce/about-us/{salamat,tekzo}-about-us`: an about page per storefront built from nested blocks (text, image, button, rows/columns with layout and spacing settings). Use this step's page block tree, one page per storefront.
- [x] **New** `ecommerce/blog/happy-customers`: name, photo, quote, rating 1–5, product, date, published.
- [x] **New** `ecommerce/blog/press-coverage`: outlet, logo, headline, article URL (http/https), date, published.
- [x] **New** `ecommerce/news-vlog/vlogs`: title, video URL (YouTube, Facebook, Vimeo or a file), thumbnail, description, status, publish date; separate from reels and news.
- [x] Reviews: **New** customer photos, a **verified buyer** flag worked out from sales (never stored), setting the rating of many reviews at once (not built, see Decisions), and a summary (average, distribution by stars, counts by status).
- [x] Outlets, FAQs, popups, reels, team, careers and applicants match the Laravel features above.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (103)

- [x] `GET /api/admin/ecommerce/all-pages` (PageController@allPage)
- [x] `POST /api/admin/ecommerce/all-pages/{page}/update` (PageController@allPageUpdate)
- [x] `GET /api/admin/ecommerce/applicants` (CareerController@applicants)
- [x] `GET /api/admin/ecommerce/applicants/{applicant}` (CareerController@showApplicant)
- [x] `GET /api/admin/ecommerce/blog-categories` (BlogCategoryController@index)
- [x] `POST /api/admin/ecommerce/blog-categories` (BlogCategoryController@store)
- [x] `DELETE /api/admin/ecommerce/blog-categories/{blog_category}` (BlogCategoryController@destroy)
- [x] `GET /api/admin/ecommerce/blog-categories/{blog_category}` (BlogCategoryController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/blog-categories/{blog_category}` (BlogCategoryController@update)
- [x] `GET /api/admin/ecommerce/blog-posts` (BlogPostController@index)
- [x] `POST /api/admin/ecommerce/blog-posts` (BlogPostController@store)
- [x] `GET /api/admin/ecommerce/blog-posts/pinned` (BlogPostController@pinned)
- [x] `POST /api/admin/ecommerce/blog-posts/pinned-order` (BlogPostController@updatePinnedOrder)
- [x] `DELETE /api/admin/ecommerce/blog-posts/{blog_post}` (BlogPostController@destroy)
- [x] `GET /api/admin/ecommerce/blog-posts/{blog_post}` (BlogPostController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/blog-posts/{blog_post}` (BlogPostController@update)
- [x] `PATCH /api/admin/ecommerce/blog-posts/{blog_post}/toggle/{field}` (BlogPostController@toggle)
- [x] `GET /api/admin/ecommerce/blog-tags` (BlogTagController@index)
- [x] `POST /api/admin/ecommerce/blog-tags` (BlogTagController@store)
- [x] `DELETE /api/admin/ecommerce/blog-tags/{blog_tag}` (BlogTagController@destroy)
- [x] `GET /api/admin/ecommerce/blog-tags/{blog_tag}` (BlogTagController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/blog-tags/{blog_tag}` (BlogTagController@update)
- [x] `GET /api/admin/ecommerce/blogs` (BlogController@index) replaced by /api/cms/news
- [x] `POST /api/admin/ecommerce/blogs` (BlogController@store) replaced by /api/cms/news
- [x] `DELETE /api/admin/ecommerce/blogs/{blog}` (BlogController@destroy) replaced by /api/cms/news
- [x] `GET /api/admin/ecommerce/blogs/{blog}` (BlogController@show) replaced by /api/cms/news
- [x] `PUT|PATCH /api/admin/ecommerce/blogs/{blog}` (BlogController@update) replaced by /api/cms/news
- [x] `GET /api/admin/ecommerce/careers` (CareerController@index)
- [x] `POST /api/admin/ecommerce/careers` (CareerController@store)
- [x] `POST /api/admin/ecommerce/careers/status/{career}` (CareerController@updateStatus)
- [x] `DELETE /api/admin/ecommerce/careers/{career}` (CareerController@destroy)
- [x] `GET /api/admin/ecommerce/careers/{career}` (CareerController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/careers/{career}` (CareerController@update)
- [x] `GET /api/admin/ecommerce/faq-categories` (FaqCategoryController@index)
- [x] `POST /api/admin/ecommerce/faq-categories` (FaqCategoryController@store)
- [x] `GET /api/admin/ecommerce/faq-categories-active` (FaqCategoryController@allActive)
- [x] `DELETE /api/admin/ecommerce/faq-categories/{faq_category}` (FaqCategoryController@destroy)
- [x] `GET /api/admin/ecommerce/faq-categories/{faq_category}` (FaqCategoryController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/faq-categories/{faq_category}` (FaqCategoryController@update)
- [x] `GET /api/admin/ecommerce/faqs` (FaqController@index)
- [x] `POST /api/admin/ecommerce/faqs` (FaqController@store)
- [x] `DELETE /api/admin/ecommerce/faqs/{faq}` (FaqController@destroy)
- [x] `GET /api/admin/ecommerce/faqs/{faq}` (FaqController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/faqs/{faq}` (FaqController@update)
- [x] `GET /api/admin/ecommerce/news` (NewsController@index)
- [x] `POST /api/admin/ecommerce/news` (NewsController@store)
- [x] `DELETE /api/admin/ecommerce/news/{news}` (NewsController@destroy)
- [x] `GET /api/admin/ecommerce/news/{news}` (NewsController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/news/{news}` (NewsController@update)
- [x] `GET /api/admin/ecommerce/our-teams` (OurTeamController@index)
- [x] `POST /api/admin/ecommerce/our-teams` (OurTeamController@store)
- [x] `DELETE /api/admin/ecommerce/our-teams/{our_team}` (OurTeamController@destroy)
- [x] `GET /api/admin/ecommerce/our-teams/{our_team}` (OurTeamController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/our-teams/{our_team}` (OurTeamController@update)
- [x] `GET /api/admin/ecommerce/outlets` (OutletController@index)
- [x] `POST /api/admin/ecommerce/outlets` (OutletController@store)
- [x] `DELETE /api/admin/ecommerce/outlets/{outlet}` (OutletController@destroy)
- [x] `GET /api/admin/ecommerce/outlets/{outlet}` (OutletController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/outlets/{outlet}` (OutletController@update)
- [x] `GET /api/admin/ecommerce/pages` (PageController@index)
- [x] `POST /api/admin/ecommerce/pages` (PageController@store)
- [x] `DELETE /api/admin/ecommerce/pages/{page}` (PageController@destroy)
- [x] `GET /api/admin/ecommerce/pages/{page}` (PageController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/pages/{page}` (PageController@update)
- [x] `GET /api/admin/ecommerce/pages/{page}/blocks` (PageBlockController@index)
- [x] `POST /api/admin/ecommerce/pages/{page}/blocks` (PageBlockController@saveTree)
- [x] `GET /api/admin/ecommerce/popup-dialogs` (PopupDialogController@index)
- [x] `POST /api/admin/ecommerce/popup-dialogs` (PopupDialogController@store)
- [x] `DELETE /api/admin/ecommerce/popup-dialogs/{popup_dialog}` (PopupDialogController@destroy)
- [x] `GET /api/admin/ecommerce/popup-dialogs/{popup_dialog}` (PopupDialogController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/popup-dialogs/{popup_dialog}` (PopupDialogController@update)
- [x] `GET /api/admin/ecommerce/reels-videos` (ReelsVideoController@index)
- [x] `POST /api/admin/ecommerce/reels-videos` (ReelsVideoController@store)
- [x] `DELETE /api/admin/ecommerce/reels-videos/{reels_video}` (ReelsVideoController@destroy)
- [x] `GET /api/admin/ecommerce/reels-videos/{reels_video}` (ReelsVideoController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/reels-videos/{reels_video}` (ReelsVideoController@update)
- [x] `GET /api/admin/ecommerce/reviews` (ReviewController@index)
- [x] `POST /api/admin/ecommerce/reviews` (ReviewController@store)
- [x] `DELETE /api/admin/ecommerce/reviews/{review}` (ReviewController@destroy)
- [x] `GET /api/admin/ecommerce/reviews/{review}` (ReviewController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/reviews/{review}` (ReviewController@update)
- [x] `GET /api/admin/ecommerce/sliders` (SliderController@index)
- [x] `POST /api/admin/ecommerce/sliders` (SliderController@store)
- [x] `PATCH /api/admin/ecommerce/sliders/status-update/{slider}` (SliderController@statusUpdate)
- [x] `DELETE /api/admin/ecommerce/sliders/{slider}` (SliderController@destroy)
- [x] `GET /api/admin/ecommerce/sliders/{slider}` (SliderController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/sliders/{slider}` (SliderController@update)
- [x] `GET /api/admin/ecommerce/tekzo-pages` (TekzoPageController@index)
- [x] `POST /api/admin/ecommerce/tekzo-pages` (TekzoPageController@store)
- [x] `DELETE /api/admin/ecommerce/tekzo-pages/{tekzo_page}` (TekzoPageController@destroy)
- [x] `GET /api/admin/ecommerce/tekzo-pages/{tekzo_page}` (TekzoPageController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/tekzo-pages/{tekzo_page}` (TekzoPageController@update)
- [x] `GET /api/admin/pos/applicants` (JobApplicationController@index) dropped: not in the live database, same as careers
- [x] `POST /api/admin/pos/applicants` (JobApplicationController@store) dropped: not in the live database, same as careers
- [x] `DELETE /api/admin/pos/applicants/{applicant}` (JobApplicationController@destroy) dropped: not in the live database, same as careers
- [x] `GET /api/admin/pos/applicants/{applicant}` (JobApplicationController@show) dropped: not in the live database, same as careers
- [x] `PUT|PATCH /api/admin/pos/applicants/{applicant}` (JobApplicationController@update) dropped: not in the live database, same as careers
- [x] `GET /api/admin/pos/entry-jobs` (EntryJobController@index) dropped: not in the live database, same as careers
- [x] `POST /api/admin/pos/entry-jobs` (EntryJobController@store) dropped: not in the live database, same as careers
- [x] `DELETE /api/admin/pos/entry-jobs/{entry_job}` (EntryJobController@destroy) dropped: not in the live database, same as careers
- [x] `GET /api/admin/pos/entry-jobs/{entry_job}` (EntryJobController@show) dropped: not in the live database, same as careers
- [x] `PUT|PATCH /api/admin/pos/entry-jobs/{entry_job}` (EntryJobController@update) dropped: not in the live database, same as careers
- [x] `GET /api/app/public/pages/{tenantSlug}/{pageSlug}/blocks` (PageBlockController@publicShow) replaced by GET /api/storefront/pages/:slug?store=

### Tables (22)

- [x] `blog_categories`: Pos/Blog/BlogCategory
- [x] `blog_post_tags`
- [x] `blog_post_views`: Pos/Blog/BlogPostView replaced by BlogPost.views
- [x] `blog_posts`: Pos/Blog/BlogPost
- [x] `blog_tags`: Pos/Blog/BlogTag
- [x] `career_applies` (legacy (no migration)): Ecommerce/Career/CareerApplie
- [x] `careers` (legacy (no migration)): Ecommerce/Career/Career
- [x] `entry_jobs` (legacy (no migration), not in live DB): Pos/EntryJob (dropped)
- [x] `faq_categories`: Ecommerce/Faq/FaqCategory
- [x] `faqs`: Ecommerce/Faq/Faq
- [x] `job_applications` (legacy (no migration), not in live DB): Pos/JobApplication (dropped)
- [x] `news`: Pos/News/News
- [x] `news_and_faqs` (not in live DB) (dropped)
- [x] `our_teams`: Ecommerce/OurTeam/OurTeam
- [x] `outlet_images`: Ecommerce/Outlet/OutletImage
- [x] `outlets`: Ecommerce/Outlet/Outlet
- [x] `page_blocks`: Pos/Page/PageBlock
- [x] `pages`: Pos/Page/Page
- [x] `popup_dialogs`: Ecommerce/PopupDialog/PopupDialog
- [x] `reels_videos`: Ecommerce/Reels/ReelsVideo
- [x] `reviews` (storefront (tekzo-api)): Ecommerce/Review/Review
- [x] `sliders`: Ecommerce/Slider/Slider

### Permissions (73)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `active_faq_categories` → `faq_categories:read`
- [x] `create_blog_categories` → `blog_categories:write`
- [x] `create_blog_posts` → `blog_posts:write`
- [x] `create_blog_tags` → `blog_tags:write`
- [x] `create_blogs` → `blogs:write` (replaced by `news:*`)
- [x] `create_careers` → `careers:write`
- [x] `create_faq_categories` → `faq_categories:write`
- [x] `create_faqs` → `faqs:write`
- [x] `create_news` → `news:write`
- [x] `create_our_teams` → `our_teams:write`
- [x] `create_outlets` → `outlets:write`
- [x] `create_pages` → `pages:write`
- [x] `create_popup_dialogs` → `popup_dialogs:write`
- [x] `create_reels_videos` → `reels_videos:write`
- [x] `create_reviews` → `reviews:write`
- [x] `create_sliders` → `sliders:write`
- [x] `create_tekzo_pages` → `pages:write`
- [x] `delete_blog_categories` → `blog_categories:delete`
- [x] `delete_blog_posts` → `blog_posts:delete`
- [x] `delete_blog_tags` → `blog_tags:delete`
- [x] `delete_blogs` → `blogs:delete` (replaced by `news:*`)
- [x] `delete_careers` → `careers:delete`
- [x] `delete_faq_categories` → `faq_categories:delete`
- [x] `delete_faqs` → `faqs:delete`
- [x] `delete_news` → `news:delete`
- [x] `delete_our_teams` → `our_teams:delete`
- [x] `delete_outlets` → `outlets:delete`
- [x] `delete_pages` → `pages:delete`
- [x] `delete_popup_dialogs` → `popup_dialogs:delete`
- [x] `delete_reels_videos` → `reels_videos:delete`
- [x] `delete_reviews` → `reviews:delete`
- [x] `delete_sliders` → `sliders:delete`
- [x] `delete_tekzo_pages` → `pages:delete`
- [x] `status_update_sliders` → `sliders:write`
- [x] `toggle_blog_posts` → `blog_posts:write`
- [x] `update_all_pages` → `pages:write`
- [x] `update_blog_categories` → `blog_categories:write`
- [x] `update_blog_posts` → `blog_posts:write`
- [x] `update_blog_tags` → `blog_tags:write`
- [x] `update_blogs` → `blogs:write` (replaced by `news:*`)
- [x] `update_career_status` → `careers:write`
- [x] `update_careers` → `careers:write`
- [x] `update_faq_categories` → `faq_categories:write`
- [x] `update_faqs` → `faqs:write`
- [x] `update_news` → `news:write`
- [x] `update_our_teams` → `our_teams:write`
- [x] `update_outlets` → `outlets:write`
- [x] `update_page_blocks` → `pages:write`
- [x] `update_pages` → `pages:write`
- [x] `update_popup_dialogs` → `popup_dialogs:write`
- [x] `update_reels_videos` → `reels_videos:write`
- [x] `update_reviews` → `reviews:write`
- [x] `update_sliders` → `sliders:write`
- [x] `update_tekzo_pages` → `pages:write`
- [x] `view_all_pages` → `pages:read`
- [x] `view_blog_categories` → `blog_categories:read`
- [x] `view_blog_posts` → `blog_posts:read`
- [x] `view_blog_tags` → `blog_tags:read`
- [x] `view_blogs` → `blogs:read` (replaced by `news:*`)
- [x] `view_career_applicants` → `careers:read`
- [x] `view_careers` → `careers:read`
- [x] `view_faq_categories` → `faq_categories:read`
- [x] `view_faqs` → `faqs:read`
- [x] `view_news` → `news:read`
- [x] `view_our_teams` → `our_teams:read`
- [x] `view_outlets` → `outlets:read`
- [x] `view_page_blocks` → `pages:read`
- [x] `view_pages` → `pages:read`
- [x] `view_popup_dialogs` → `popup_dialogs:read`
- [x] `view_reels_videos` → `reels_videos:read`
- [x] `view_reviews` → `reviews:read`
- [x] `view_sliders` → `sliders:read`
- [x] `view_tekzo_pages` → `pages:read`

</details>
