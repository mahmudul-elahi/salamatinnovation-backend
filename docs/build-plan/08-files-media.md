# Step 08: Files and media library

**Status:** ⬜ · **Depends on:** 07

## Goal
One way to upload, store and serve every file: product and blog images, customer price documents, employee documents, invoices, attendance selfies. Plus the media manager screen (folders, upload, alt text, bulk delete).

## Laravel code to read
- Spatie Media Library: `media` table, `registerMediaCollections()` on User, Product, PreOwned and others
- `Pos/Media/MediaController.php` (`medias`, `media-folders`, `folder-create`, `upload-medias/{folderId?}`, `upload-medias-chunk/{folderId?}`, `medias/alt-text/{media}`, `medias/bulk-delete`, `DELETE medias/{media}`), model `MediaFolder`
- `Services/Upload/ChunkedUploadService.php` (chunked upload: receive, reassemble, extension and size limits)
- `Http/Controllers/Concerns/StoresPriceDocument.php` (customer/supplier price documents, normal + chunked)
- `Models/Pos/Attachment/Attachment.php` (`attachments` table)
- `Helpers/Traits/S3ToLocalPathTrait.php`, `ReplaceCdnUrl` middleware (CDN URL rewriting)

## Laravel behaviour to match
- Folders, upload one or many files into a folder, list with search and paging, edit alt text, delete one, bulk delete.
- Large files are uploaded in chunks.
- Files live on S3; responses carry CDN URLs.

## NestJS design
```prisma
model File {
  id           String     @id @default(uuid())
  key          String     @unique
  bucket       String
  folderId     String?
  purpose      FilePurpose /// MEDIA, PRODUCT_IMAGE, PRICE_DOCUMENT, EMPLOYEE_DOCUMENT, SELFIE, ATTACHMENT, EXPORT...
  originalName String
  mimeType     String
  size         Int
  width        Int?
  height       Int?
  altText      String?
  status       FileStatus @default(PENDING) /// PENDING until confirmed, then READY
  isPublic     Boolean    @default(false)   /// storefront images are public (CDN); the rest use signed links
  uploadedBy   String
  createdAt    DateTime   @default(now())
  updatedAt    DateTime   @updatedAt
  @@index([folderId])
  @@map("files")
}
model FileFolder { id String @id @default(uuid())  name String  parentId String?  createdAt DateTime @default(now())  @@map("file_folders") }
```
- ⭐ **Upload straight to storage:** `POST /api/files/uploads` returns a presigned PUT URL (or multipart-upload part URLs for big files). The browser uploads to MinIO/S3, then calls `POST /api/files/:id/confirm`. The server checks the type and size, makes image variants (sharp: webp, 3 sizes), and marks the file READY. This replaces chunked upload through PHP.
- **Public vs private:** storefront images go to a public bucket behind the CDN (`CDN_BASE_URL`). Everything else is private, with 1-hour signed links (like employee photos today).
- **Attachments:** any module links files through its own `fileId` columns. There is no generic polymorphic table.
- `FilesService`: `presignUpload(purpose)`, `confirm()`, `url(file)`, `remove()`, `copyFromUrl()` (used by the migration in step 30).
- Nightly job: delete PENDING files older than 24 h, and files that no record uses (when `purpose` is a temporary type).

| Endpoint | Permission | Laravel |
|---|---|---|
| `POST /api/files/uploads`, `POST /api/files/:id/confirm` | `files:write` or the owning module's write permission | `upload-medias`, `upload-medias-chunk`, `*-price-document-chunk` |
| `GET /api/files?folderId=&search=&type=` | `files:read` | `medias` |
| `PATCH /api/files/:id` (alt text, folder) | `files:write` | `medias/alt-text/{media}` |
| `DELETE /api/files/:id`, `POST /api/files/bulk-delete` | `files:delete` | `DELETE medias/{media}`, `medias/bulk-delete` |
| `GET /api/file-folders`, `POST /api/file-folders` (+ rename/delete) | `files:read`, `files:write` | `media-folders`, `folder-create` |

## Tests
- E2e: presign → upload to MinIO → confirm → signed link works; a wrong type is rejected at confirm; bulk delete removes the objects.

## Done when
- [ ] Employee photos (step 05) use `FilesService`.
- [ ] The step 30 migration can copy every Spatie `media` row into `files` (keep the old URL in `legacyUrl` for redirects).

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] **New** `general/media`: folders can be **locked**; the frontend opens them with a shared master PIN. Recommended instead: a `files:locked` permission (no shared secret), with locking audited. ⚠️ Owner decision if a PIN is still wanted (then hash it, rate-limit tries, and audit every unlock).
- [ ] File types the media screen shows: image, PDF, video; stats by type, size and folder count.

- [ ] ⭐ Scan uploads for malware (ClamAV in its own container) before they are stored: employee documents, price documents, chat media and storefront form attachments come from outside. A file that fails the scan is refused; a scanner outage queues the file as "pending scan" instead of accepting it unchecked.

- [ ] Employee documents (step 06) are stored in MinIO by `fileKey` with their name, type and size: move them onto the files library (a file id), keeping the content-type check and the download-as-attachment links.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (8)

- [ ] `POST /api/admin/ecommerce/folder-create` (MediaController@folderCreate)
- [ ] `GET /api/admin/ecommerce/media-folders` (MediaController@allFolders)
- [ ] `GET /api/admin/ecommerce/medias` (MediaController@allMedias)
- [ ] `PATCH /api/admin/ecommerce/medias/alt-text/{media}` (MediaController@updateAltText)
- [ ] `POST /api/admin/ecommerce/medias/bulk-delete` (MediaController@bulkDelete)
- [ ] `DELETE /api/admin/ecommerce/medias/{media}` (MediaController@delete)
- [ ] `POST /api/admin/ecommerce/upload-medias-chunk/{folderId?}` (MediaController@uploadMediaChunk)
- [ ] `POST /api/admin/ecommerce/upload-medias/{folderId?}` (MediaController@updateMedia)

### Tables (3)

- [ ] `attachments`: Pos/Attachment/Attachment
- [ ] `media`
- [ ] `media_folders`: Ecommerce/MediaFolder/MediaFolder

### Permissions (7)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `bulk_delete_medias` → `files:delete`
- [ ] `create_media_alt_text` → `files:write`
- [ ] `create_media_folders` → `files:write`
- [ ] `delete_medias` → `files:delete`
- [ ] `update_medias` → `files:write`
- [ ] `upload_medias_video` → `files:write`
- [ ] `view_medias` → `files:read`

</details>
