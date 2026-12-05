/**
 * Emitted after a catalog change is saved, so the storefront's pages and
 * search documents can be refreshed (step 27; Laravel revalidate()). Each
 * carries IDs only.
 */
export const CatalogEvent = {
  /** `{ productId }` */
  ProductChanged: 'catalog.product.changed',
  /** `{ categoryId }`; null when many changed (reorder). */
  CategoryChanged: 'catalog.category.changed',
  /** `{ brandId }`; null when many changed (reorder). */
  BrandChanged: 'catalog.brand.changed',
} as const;
