# Storefront API (tekzo-api) parity

With storefront option A ([step 25](../25-online-orders-payments.md)) this backend replaces `tekzo/tekzo-api`. These are its 134 API routes, read from its `routes/` folder on 2026-12-08, each under the step that builds it. Tick a box when NestJS covers it, or write "replaced" or "dropped" with the reason. `tekzo-api` can be switched off when every box is ticked and `tekzo_website` calls this API.

The paths and answers are new, not copies: `tekzo_website` has to be changed to use them.

## Step 25: accounts, cart, orders, payments (60)

- [x] `POST /api/v1/auth/login` → POST /api/storefront/auth/login
- [x] `POST /api/v1/auth/social/{provider}` → POST /api/storefront/auth/social/:provider
- [x] `POST /api/v1/auth/register` → POST /api/storefront/auth/register
- [x] `POST /api/v1/auth/forgot-password` → POST /api/storefront/auth/forgot-password
- [x] `POST /api/v1/auth/verify-otp` → replaced: reset-password takes the code and the new password together
- [x] `POST /api/v1/auth/confirm-password` → POST /api/storefront/auth/reset-password
- [x] `GET /api/v1/customer/dashboard` → GET /api/storefront/me/dashboard
- [x] `GET /api/v1/customer/profile` → GET /api/storefront/me
- [x] `POST /api/v1/customer/profile` → PATCH /api/storefront/me, picture: PUT /api/storefront/me/photo
- [x] `GET /api/v1/customer/social-accounts` → GET /api/storefront/me/social-accounts
- [x] `POST /api/v1/customer/social-accounts/{provider}` → POST /api/storefront/me/social-accounts/:provider
- [x] `DELETE /api/v1/customer/social-accounts/{provider}` → DELETE /api/storefront/me/social-accounts/:provider
- [x] `POST /api/v1/customer/change-password` → POST /api/storefront/me/password
- [x] `POST /api/v1/customer/logout` → POST /api/storefront/me/logout
- [x] `POST /api/v1/customer/email-verify-request` → POST /api/storefront/me/email
- [x] `POST /api/v1/customer/email-verify` → POST /api/storefront/me/email/confirm
- [x] `GET /api/v1/customer/shipping-address` → GET /api/storefront/me/addresses
- [x] `GET /api/v1/customer/addresses` → GET /api/storefront/me/addresses
- [x] `POST /api/v1/customer/addresses` → POST /api/storefront/me/addresses
- [x] `GET /api/v1/customer/addresses/{address}` → GET /api/storefront/me/addresses (in the list)
- [x] `PUT /api/v1/customer/addresses/{address}` → PATCH /api/storefront/me/addresses/:id
- [x] `DELETE /api/v1/customer/addresses/{address}` → DELETE /api/storefront/me/addresses/:id
- [x] `PATCH /api/v1/customer/default-address/{address}` → PATCH /api/storefront/me/addresses/:id (isDefault)
- [x] `GET /api/v1/customer/default-address` → GET /api/storefront/me/addresses (isDefault)
- [x] `GET /api/v1/customer/orders` → GET /api/storefront/me/orders
- [x] `GET /api/v1/customer/orders/{id}/detail` → GET /api/storefront/me/orders/:id
- [x] `GET /api/v1/customer/orders/{id}/payment-history` → GET /api/storefront/me/orders/:id (payments)
- [x] `GET /api/v1/customer/orders/{id}/tracking` → GET /api/storefront/me/orders/:id (`history`, `parcels`)
- [x] `GET /api/v1/customer/recent-orders` → GET /api/storefront/me/orders
- [x] `GET /api/v1/customer/statistics` → GET /api/storefront/me/dashboard
- [x] `GET /api/v1/customer/carts` → GET /api/storefront/me/cart
- [x] `POST /api/v1/customer/carts` → POST /api/storefront/me/cart
- [x] `PUT /api/v1/customer/carts/{cart}` → PATCH /api/storefront/me/cart/:id
- [x] `DELETE /api/v1/customer/carts/{id}` → DELETE /api/storefront/me/cart/:id
- [x] `PATCH /api/v1/customer/carts/item/select-toggle` → PATCH /api/storefront/me/cart (isSelected)
- [x] `GET /api/v1/customer/wishlists` → GET /api/storefront/me/wishlist
- [x] `POST /api/v1/customer/wishlists` → PUT /api/storefront/me/wishlist/:variantId
- [x] `PUT /api/v1/customer/wishlists/{wishlist}` → dropped: a wish has no quantity
- [x] `DELETE /api/v1/customer/wishlists/{id}` → DELETE /api/storefront/me/wishlist/:variantId
- [x] `PATCH /api/v1/customer/wishlists/item/select-toggle` → dropped: no ticks on a wishlist
- [x] `POST /api/v1/customer/checkouts` → POST /api/storefront/me/orders
- [x] `POST /api/v1/customer/orders/{orderId}/repay` → POST /api/storefront/me/orders/:id/pay
- [x] `POST /api/v1/customer/gust-buy-now` → POST /api/storefront/orders
- [x] `POST /api/v1/customer/gust-repay` → POST /api/storefront/orders/:number/pay
- [x] `POST /api/v1/customer/success` → POST /api/storefront/payments/sslcommerz/:result
- [x] `POST /api/v1/customer/cancel` → POST /api/storefront/payments/sslcommerz/:result
- [x] `POST /api/v1/customer/fail` → POST /api/storefront/payments/sslcommerz/:result
- [x] `GET /api/v1/customer/bkash-callback` → GET /api/storefront/payments/bkash/callback
- [x] `GET /api/v1/customer/invoice-download` → GET /api/storefront/orders/:number/invoice?token=
- [x] `GET /api/v1/customer/recent-order` → GET /api/storefront/orders/:number?token=
- [x] `POST /api/v1/customer/warranty-claims` → POST /api/storefront/warranty-requests
- [x] `GET /api/v1/order-statuses` → replaced: every order carries `status` and `statusLabel`
- [x] `GET /api/v1/policies` → GET /api/public/storefronts/:slug/policies (step 07)
- [x] `GET /api/v1/policies/{type}` → GET /api/public/storefronts/:slug/policies/:key (step 07)
- [x] `GET /api/v1/settings` → GET /api/public/settings?storefront= (step 07)
- [x] `POST /api/v1/order-tracking` → GET /api/storefront/order-tracking/:number
- [x] `POST /api/v1/product-verify` → POST /api/storefront/product-verifications/search
- [x] `GET /api/v1/districts` → GET /api/storefront/districts
- [x] `GET /api/v1/areas/{id}` → GET /api/storefront/districts/:id/areas
- [x] `POST /api/webhook/sslcommerz/ipn` → POST /api/webhooks/sslcommerz

## Step 26: coupons, offers, loyalty, EMI, pre-owned, sell-device requests (23)

- [x] `POST /api/v1/customer/apply-coupon` → replaced: `couponCode` in POST /api/storefront/me/cart/quote and /me/orders
- [x] `DELETE /api/v1/customer/remove-coupon` → replaced: leave `couponCode` out
- [x] `POST /api/v1/customer/sell-device-requests/upload-image` → POST /api/storefront/me/sell-requests/:id/images
- [x] `GET /api/v1/customer/sell-device-requests` → GET /api/storefront/me/sell-requests
- [x] `POST /api/v1/customer/sell-device-requests` → POST /api/storefront/me/sell-requests
- [x] `GET /api/v1/customer/sell-device-requests/{sell-device-request}` → GET /api/storefront/me/sell-requests/:id
- [x] `PUT /api/v1/customer/sell-device-requests/{sell-device-request}` → PATCH /api/storefront/me/sell-requests/:id
- [x] `DELETE /api/v1/customer/sell-device-requests/{sell-device-request}` → DELETE /api/storefront/me/sell-requests/:id
- [x] `POST /api/v1/customer/gust-check-coupon` → POST /api/storefront/quote (`couponCode`)
- [x] `GET /api/v1/flash-sale-products` → GET /api/storefront/offers/:slug
- [x] `GET /api/v1/flash-sales` → GET /api/storefront/offers (type FLASH_SALE)
- [x] `GET /api/v1/home-pre-owned-products` → GET /api/storefront/pre-owned
- [x] `GET /api/v1/pre-owned-related/{slug}/products` → GET /api/storefront/pre-owned/:id (related)
- [x] `GET /api/v1/offers` → GET /api/storefront/offers
- [x] `GET /api/v1/offer/{slug}/products` → GET /api/storefront/offers/:slug
- [x] `GET /api/v1/pre-owneds` → GET /api/storefront/pre-owned
- [x] `GET /api/v1/pre-owneds/grouped` → GET /api/storefront/pre-owned/models
- [x] `GET /api/v1/pre-owneds/brands` → GET /api/storefront/pre-owned/filters
- [x] `GET /api/v1/pre-owneds/{slug}/products` → GET /api/storefront/pre-owned/models/:slug
- [x] `GET /api/v1/conditions` → GET /api/storefront/pre-owned/filters
- [x] `GET /api/v1/storages` → GET /api/storefront/pre-owned/filters
- [x] `GET /api/v1/emi-list` → GET /api/storefront/emi-plans
- [x] `GET /api/v1/elite` → GET /api/storefront/elite-tiers, /me/loyalty

## Step 27: home, catalog, search, blog, reviews, careers, content (46)

- [x] `GET /api/v1/refurbisheds` → GET /api/storefront/products?isRefurbished=true
- [x] `GET /api/v1/refurbished-brands` → GET /api/storefront/brands?isRefurbished=true
- [x] `GET /api/v1/customer/delivered-products` → GET /api/storefront/me/delivered-items
- [x] `GET /api/v1/customer/delivered-products/{orderListId}` → replaced: delivered-items holds the review
- [x] `GET /api/v1/customer/reviews` → GET /api/storefront/me/reviews
- [x] `POST /api/v1/customer/reviews` → PUT /api/storefront/me/reviews/:orderItemId
- [x] `GET /api/v1/customer/orders/{order}/product` → replaced: delivered-items
- [x] `GET /api/v1/search-products` → GET /api/storefront/products?search=
- [x] `GET /api/v1/search` → GET /api/storefront/products?search=
- [x] `GET /api/v1/home-categories` → GET /api/storefront/categories
- [x] `GET /api/v1/categories` → GET /api/storefront/categories
- [x] `GET /api/v1/category-tree` → GET /api/storefront/categories
- [x] `GET /api/v1/brands` → GET /api/storefront/brands
- [x] `GET /api/v1/all-brands` → GET /api/storefront/brands
- [x] `GET /api/v1/category-products` → GET /api/storefront/categories/showcase
- [x] `GET /api/v1/sliders` → GET /api/storefront/sliders
- [x] `GET /api/v1/featured-products` → GET /api/storefront/products?flag=FEATURED
- [x] `GET /api/v1/home-new-arrival-products` → GET /api/storefront/products?isNew=true
- [x] `GET /api/v1/new-arrival-products` → GET /api/storefront/products?isNew=true
- [x] `GET /api/v1/news` → GET /api/storefront/news
- [x] `GET /api/v1/blogs` → GET /api/storefront/blog/posts
- [x] `GET /api/v1/blogs/{slug}` → GET /api/storefront/blog/posts/:slug
- [x] `GET /api/v1/featured-blogs` → blog/posts?list=featured
- [x] `GET /api/v1/recent-blogs` → blog/posts
- [x] `GET /api/v1/popular-blogs` → blog/posts?list=popular
- [x] `GET /api/v1/trending-blogs` → blog/posts?list=trending
- [x] `GET /api/v1/blog-tags/{slug}` → blog/posts?tag=
- [x] `GET /api/v1/reels-videos` → GET /api/storefront/reels
- [x] `GET /api/v1/shops` → GET /api/storefront/products
- [x] `GET /api/v1/products` → GET /api/storefront/products/slugs
- [x] `GET /api/v1/product/{slug}` → GET /api/storefront/products/:slug
- [x] `GET /api/v1/product/{slug}/reviews` → GET /api/storefront/products/:slug/reviews
- [x] `GET /api/v1/related/{slug}/products` → `related` of the product page
- [x] `GET /api/v1/category/{slug}` → GET /api/storefront/categories/:slug
- [x] `GET /api/v1/category/{slug}/products` → GET /api/storefront/products?category=
- [x] `GET /api/v1/brand/{slug}/products` → GET /api/storefront/brands/:slug and products?brand=
- [x] `POST /api/v1/contacts` → POST /api/storefront/contact-messages
- [x] `GET /api/v1/careers` → GET /api/storefront/careers
- [x] `GET /api/v1/careers/{slug}` → GET /api/storefront/careers/:slug
- [x] `GET /api/v1/faqs` → GET /api/storefront/faqs
- [x] `GET /api/v1/outlets` → GET /api/storefront/outlets
- [x] `GET /api/v1/outlets/{slug}/detail` → GET /api/storefront/outlets/:slug
- [x] `GET /api/v1/our-teams` → GET /api/storefront/team
- [x] `POST /api/v1/job-apply/{slug}` → POST /api/storefront/careers/:slug/applications
- [x] `GET /api/v1/popup-dialogs` → GET /api/storefront/popup
- [x] `DELETE /api/v1/response-cache` → dropped: no such cache

## Step 28: SMS codes (4)

- [x] `POST /api/v1/customer/phone-verify-request` → POST /api/storefront/me/phone
- [x] `POST /api/v1/customer/phone-verify` → POST /api/storefront/me/phone/confirm
- [x] `POST /api/v1/customer/gust-phone-verify-request` → POST /api/storefront/guest-phone
- [x] `POST /api/v1/customer/gust-phone-verify` → POST /api/storefront/guest-phone/confirm

## Step 32: SEO (1)

- [x] `GET /api/v1/seos/{pageSlug}` → GET /api/storefront/seo?store=&page=
