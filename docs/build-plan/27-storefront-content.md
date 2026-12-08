# Step 27: Storefront content (CMS), recruitment, search index, cache refresh

**Status:** ⬜ · **Depends on:** 12, 08 (can run in parallel with steps 14–24)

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

- [ ] Sliders: the frontend replaced Laravel's simple sliders with the hero campaign studio, now step 33.
- [ ] **New** `ecommerce/about-us/{salamat,tekzo}-about-us`: an about page per storefront built from nested blocks (text, image, button, rows/columns with layout and spacing settings). Use this step's page block tree, one page per storefront.
- [ ] **New** `ecommerce/blog/happy-customers`: name, photo, quote, rating 1–5, product, date, published.
- [ ] **New** `ecommerce/blog/press-coverage`: outlet, logo, headline, article URL (http/https), date, published.
- [ ] **New** `ecommerce/news-vlog/vlogs`: title, video URL (YouTube, Facebook, Vimeo or a file), thumbnail, description, status, publish date; separate from reels and news.
- [ ] Reviews: **New** customer photos, a **verified buyer** flag worked out from sales (never stored), setting the rating of many reviews at once, and a summary (average, distribution by stars, counts by status).
- [ ] Outlets, FAQs, popups, reels, team, careers and applicants match the Laravel features above.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (103)

- [ ] `GET /api/admin/ecommerce/all-pages` (PageController@allPage)
- [ ] `POST /api/admin/ecommerce/all-pages/{page}/update` (PageController@allPageUpdate)
- [ ] `GET /api/admin/ecommerce/applicants` (CareerController@applicants)
- [ ] `GET /api/admin/ecommerce/applicants/{applicant}` (CareerController@showApplicant)
- [ ] `GET /api/admin/ecommerce/blog-categories` (BlogCategoryController@index)
- [ ] `POST /api/admin/ecommerce/blog-categories` (BlogCategoryController@store)
- [ ] `DELETE /api/admin/ecommerce/blog-categories/{blog_category}` (BlogCategoryController@destroy)
- [ ] `GET /api/admin/ecommerce/blog-categories/{blog_category}` (BlogCategoryController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/blog-categories/{blog_category}` (BlogCategoryController@update)
- [ ] `GET /api/admin/ecommerce/blog-posts` (BlogPostController@index)
- [ ] `POST /api/admin/ecommerce/blog-posts` (BlogPostController@store)
- [ ] `GET /api/admin/ecommerce/blog-posts/pinned` (BlogPostController@pinned)
- [ ] `POST /api/admin/ecommerce/blog-posts/pinned-order` (BlogPostController@updatePinnedOrder)
- [ ] `DELETE /api/admin/ecommerce/blog-posts/{blog_post}` (BlogPostController@destroy)
- [ ] `GET /api/admin/ecommerce/blog-posts/{blog_post}` (BlogPostController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/blog-posts/{blog_post}` (BlogPostController@update)
- [ ] `PATCH /api/admin/ecommerce/blog-posts/{blog_post}/toggle/{field}` (BlogPostController@toggle)
- [ ] `GET /api/admin/ecommerce/blog-tags` (BlogTagController@index)
- [ ] `POST /api/admin/ecommerce/blog-tags` (BlogTagController@store)
- [ ] `DELETE /api/admin/ecommerce/blog-tags/{blog_tag}` (BlogTagController@destroy)
- [ ] `GET /api/admin/ecommerce/blog-tags/{blog_tag}` (BlogTagController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/blog-tags/{blog_tag}` (BlogTagController@update)
- [ ] `GET /api/admin/ecommerce/blogs` (BlogController@index)
- [ ] `POST /api/admin/ecommerce/blogs` (BlogController@store)
- [ ] `DELETE /api/admin/ecommerce/blogs/{blog}` (BlogController@destroy)
- [ ] `GET /api/admin/ecommerce/blogs/{blog}` (BlogController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/blogs/{blog}` (BlogController@update)
- [ ] `GET /api/admin/ecommerce/careers` (CareerController@index)
- [ ] `POST /api/admin/ecommerce/careers` (CareerController@store)
- [ ] `POST /api/admin/ecommerce/careers/status/{career}` (CareerController@updateStatus)
- [ ] `DELETE /api/admin/ecommerce/careers/{career}` (CareerController@destroy)
- [ ] `GET /api/admin/ecommerce/careers/{career}` (CareerController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/careers/{career}` (CareerController@update)
- [ ] `GET /api/admin/ecommerce/faq-categories` (FaqCategoryController@index)
- [ ] `POST /api/admin/ecommerce/faq-categories` (FaqCategoryController@store)
- [ ] `GET /api/admin/ecommerce/faq-categories-active` (FaqCategoryController@allActive)
- [ ] `DELETE /api/admin/ecommerce/faq-categories/{faq_category}` (FaqCategoryController@destroy)
- [ ] `GET /api/admin/ecommerce/faq-categories/{faq_category}` (FaqCategoryController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/faq-categories/{faq_category}` (FaqCategoryController@update)
- [ ] `GET /api/admin/ecommerce/faqs` (FaqController@index)
- [ ] `POST /api/admin/ecommerce/faqs` (FaqController@store)
- [ ] `DELETE /api/admin/ecommerce/faqs/{faq}` (FaqController@destroy)
- [ ] `GET /api/admin/ecommerce/faqs/{faq}` (FaqController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/faqs/{faq}` (FaqController@update)
- [ ] `GET /api/admin/ecommerce/news` (NewsController@index)
- [ ] `POST /api/admin/ecommerce/news` (NewsController@store)
- [ ] `DELETE /api/admin/ecommerce/news/{news}` (NewsController@destroy)
- [ ] `GET /api/admin/ecommerce/news/{news}` (NewsController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/news/{news}` (NewsController@update)
- [ ] `GET /api/admin/ecommerce/our-teams` (OurTeamController@index)
- [ ] `POST /api/admin/ecommerce/our-teams` (OurTeamController@store)
- [ ] `DELETE /api/admin/ecommerce/our-teams/{our_team}` (OurTeamController@destroy)
- [ ] `GET /api/admin/ecommerce/our-teams/{our_team}` (OurTeamController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/our-teams/{our_team}` (OurTeamController@update)
- [ ] `GET /api/admin/ecommerce/outlets` (OutletController@index)
- [ ] `POST /api/admin/ecommerce/outlets` (OutletController@store)
- [ ] `DELETE /api/admin/ecommerce/outlets/{outlet}` (OutletController@destroy)
- [ ] `GET /api/admin/ecommerce/outlets/{outlet}` (OutletController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/outlets/{outlet}` (OutletController@update)
- [ ] `GET /api/admin/ecommerce/pages` (PageController@index)
- [ ] `POST /api/admin/ecommerce/pages` (PageController@store)
- [ ] `DELETE /api/admin/ecommerce/pages/{page}` (PageController@destroy)
- [ ] `GET /api/admin/ecommerce/pages/{page}` (PageController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/pages/{page}` (PageController@update)
- [ ] `GET /api/admin/ecommerce/pages/{page}/blocks` (PageBlockController@index)
- [ ] `POST /api/admin/ecommerce/pages/{page}/blocks` (PageBlockController@saveTree)
- [ ] `GET /api/admin/ecommerce/popup-dialogs` (PopupDialogController@index)
- [ ] `POST /api/admin/ecommerce/popup-dialogs` (PopupDialogController@store)
- [ ] `DELETE /api/admin/ecommerce/popup-dialogs/{popup_dialog}` (PopupDialogController@destroy)
- [ ] `GET /api/admin/ecommerce/popup-dialogs/{popup_dialog}` (PopupDialogController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/popup-dialogs/{popup_dialog}` (PopupDialogController@update)
- [ ] `GET /api/admin/ecommerce/reels-videos` (ReelsVideoController@index)
- [ ] `POST /api/admin/ecommerce/reels-videos` (ReelsVideoController@store)
- [ ] `DELETE /api/admin/ecommerce/reels-videos/{reels_video}` (ReelsVideoController@destroy)
- [ ] `GET /api/admin/ecommerce/reels-videos/{reels_video}` (ReelsVideoController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/reels-videos/{reels_video}` (ReelsVideoController@update)
- [ ] `GET /api/admin/ecommerce/reviews` (ReviewController@index)
- [ ] `POST /api/admin/ecommerce/reviews` (ReviewController@store)
- [ ] `DELETE /api/admin/ecommerce/reviews/{review}` (ReviewController@destroy)
- [ ] `GET /api/admin/ecommerce/reviews/{review}` (ReviewController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/reviews/{review}` (ReviewController@update)
- [ ] `GET /api/admin/ecommerce/sliders` (SliderController@index)
- [ ] `POST /api/admin/ecommerce/sliders` (SliderController@store)
- [ ] `PATCH /api/admin/ecommerce/sliders/status-update/{slider}` (SliderController@statusUpdate)
- [ ] `DELETE /api/admin/ecommerce/sliders/{slider}` (SliderController@destroy)
- [ ] `GET /api/admin/ecommerce/sliders/{slider}` (SliderController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/sliders/{slider}` (SliderController@update)
- [ ] `GET /api/admin/ecommerce/tekzo-pages` (TekzoPageController@index)
- [ ] `POST /api/admin/ecommerce/tekzo-pages` (TekzoPageController@store)
- [ ] `DELETE /api/admin/ecommerce/tekzo-pages/{tekzo_page}` (TekzoPageController@destroy)
- [ ] `GET /api/admin/ecommerce/tekzo-pages/{tekzo_page}` (TekzoPageController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/tekzo-pages/{tekzo_page}` (TekzoPageController@update)
- [ ] `GET /api/admin/pos/applicants` (JobApplicationController@index)
- [ ] `POST /api/admin/pos/applicants` (JobApplicationController@store)
- [ ] `DELETE /api/admin/pos/applicants/{applicant}` (JobApplicationController@destroy)
- [ ] `GET /api/admin/pos/applicants/{applicant}` (JobApplicationController@show)
- [ ] `PUT|PATCH /api/admin/pos/applicants/{applicant}` (JobApplicationController@update)
- [ ] `GET /api/admin/pos/entry-jobs` (EntryJobController@index)
- [ ] `POST /api/admin/pos/entry-jobs` (EntryJobController@store)
- [ ] `DELETE /api/admin/pos/entry-jobs/{entry_job}` (EntryJobController@destroy)
- [ ] `GET /api/admin/pos/entry-jobs/{entry_job}` (EntryJobController@show)
- [ ] `PUT|PATCH /api/admin/pos/entry-jobs/{entry_job}` (EntryJobController@update)
- [ ] `GET /api/app/public/pages/{tenantSlug}/{pageSlug}/blocks` (PageBlockController@publicShow)

### Tables (22)

- [ ] `blog_categories`: Pos/Blog/BlogCategory
- [ ] `blog_post_tags`
- [ ] `blog_post_views`: Pos/Blog/BlogPostView
- [ ] `blog_posts`: Pos/Blog/BlogPost
- [ ] `blog_tags`: Pos/Blog/BlogTag
- [ ] `career_applies` (legacy (no migration)): Ecommerce/Career/CareerApplie
- [ ] `careers` (legacy (no migration)): Ecommerce/Career/Career
- [ ] `entry_jobs` (legacy (no migration), not in live DB): Pos/EntryJob
- [ ] `faq_categories`: Ecommerce/Faq/FaqCategory
- [ ] `faqs`: Ecommerce/Faq/Faq
- [ ] `job_applications` (legacy (no migration), not in live DB): Pos/JobApplication
- [ ] `news`: Pos/News/News
- [ ] `news_and_faqs` (not in live DB)
- [ ] `our_teams`: Ecommerce/OurTeam/OurTeam
- [ ] `outlet_images`: Ecommerce/Outlet/OutletImage
- [ ] `outlets`: Ecommerce/Outlet/Outlet
- [ ] `page_blocks`: Pos/Page/PageBlock
- [ ] `pages`: Pos/Page/Page
- [ ] `popup_dialogs`: Ecommerce/PopupDialog/PopupDialog
- [ ] `reels_videos`: Ecommerce/Reels/ReelsVideo
- [ ] `reviews` (storefront (tekzo-api)): Ecommerce/Review/Review
- [ ] `sliders`: Ecommerce/Slider/Slider

### Permissions (73)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `active_faq_categories` → `faq_categories:read`
- [ ] `create_blog_categories` → `blog_categories:write`
- [ ] `create_blog_posts` → `blog_posts:write`
- [ ] `create_blog_tags` → `blog_tags:write`
- [ ] `create_blogs` → `blogs:write`
- [ ] `create_careers` → `careers:write`
- [ ] `create_faq_categories` → `faq_categories:write`
- [ ] `create_faqs` → `faqs:write`
- [ ] `create_news` → `news:write`
- [ ] `create_our_teams` → `our_teams:write`
- [ ] `create_outlets` → `outlets:write`
- [ ] `create_pages` → `pages:write`
- [ ] `create_popup_dialogs` → `popup_dialogs:write`
- [ ] `create_reels_videos` → `reels_videos:write`
- [ ] `create_reviews` → `reviews:write`
- [ ] `create_sliders` → `sliders:write`
- [ ] `create_tekzo_pages` → `pages:write`
- [ ] `delete_blog_categories` → `blog_categories:delete`
- [ ] `delete_blog_posts` → `blog_posts:delete`
- [ ] `delete_blog_tags` → `blog_tags:delete`
- [ ] `delete_blogs` → `blogs:delete`
- [ ] `delete_careers` → `careers:delete`
- [ ] `delete_faq_categories` → `faq_categories:delete`
- [ ] `delete_faqs` → `faqs:delete`
- [ ] `delete_news` → `news:delete`
- [ ] `delete_our_teams` → `our_teams:delete`
- [ ] `delete_outlets` → `outlets:delete`
- [ ] `delete_pages` → `pages:delete`
- [ ] `delete_popup_dialogs` → `popup_dialogs:delete`
- [ ] `delete_reels_videos` → `reels_videos:delete`
- [ ] `delete_reviews` → `reviews:delete`
- [ ] `delete_sliders` → `sliders:delete`
- [ ] `delete_tekzo_pages` → `pages:delete`
- [ ] `status_update_sliders` → `sliders:write`
- [ ] `toggle_blog_posts` → `blog_posts:write`
- [ ] `update_all_pages` → `pages:write`
- [ ] `update_blog_categories` → `blog_categories:write`
- [ ] `update_blog_posts` → `blog_posts:write`
- [ ] `update_blog_tags` → `blog_tags:write`
- [ ] `update_blogs` → `blogs:write`
- [ ] `update_career_status` → `careers:write`
- [ ] `update_careers` → `careers:write`
- [ ] `update_faq_categories` → `faq_categories:write`
- [ ] `update_faqs` → `faqs:write`
- [ ] `update_news` → `news:write`
- [ ] `update_our_teams` → `our_teams:write`
- [ ] `update_outlets` → `outlets:write`
- [ ] `update_page_blocks` → `pages:write`
- [ ] `update_pages` → `pages:write`
- [ ] `update_popup_dialogs` → `popup_dialogs:write`
- [ ] `update_reels_videos` → `reels_videos:write`
- [ ] `update_reviews` → `reviews:write`
- [ ] `update_sliders` → `sliders:write`
- [ ] `update_tekzo_pages` → `pages:write`
- [ ] `view_all_pages` → `pages:read`
- [ ] `view_blog_categories` → `blog_categories:read`
- [ ] `view_blog_posts` → `blog_posts:read`
- [ ] `view_blog_tags` → `blog_tags:read`
- [ ] `view_blogs` → `blogs:read`
- [ ] `view_career_applicants` → `careers:read`
- [ ] `view_careers` → `careers:read`
- [ ] `view_faq_categories` → `faq_categories:read`
- [ ] `view_faqs` → `faqs:read`
- [ ] `view_news` → `news:read`
- [ ] `view_our_teams` → `our_teams:read`
- [ ] `view_outlets` → `outlets:read`
- [ ] `view_page_blocks` → `pages:read`
- [ ] `view_pages` → `pages:read`
- [ ] `view_popup_dialogs` → `popup_dialogs:read`
- [ ] `view_reels_videos` → `reels_videos:read`
- [ ] `view_reviews` → `reviews:read`
- [ ] `view_sliders` → `sliders:read`
- [ ] `view_tekzo_pages` → `pages:read`

</details>
