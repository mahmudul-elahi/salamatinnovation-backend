# Step 08: Files and media library

**Status:** ✅ Done (completed 2026-12-03; frontend wiring and an owner decision listed below) · **Depends on:** 07

## Goal
One way to upload, store and serve every file: product and blog images, customer price documents, employee documents, invoices, attendance selfies. Plus the media manager screen (folders, upload, alt text, bulk delete).

## What exists
- **Storage** (`src/infrastructure/storage/`):
  - Object storage goes through `@nestjs/storage` (`S3Disk`, MinIO or any S3). The old `MinioService` is gone.
  - Two disks:
    - `files` talks to `MINIO_ENDPOINT`;
    - `signing` signs links for `MINIO_PUBLIC_URL`, the address browsers reach (it is the same disk when that is unset).
  - `BucketBootstrap` creates the bucket on start (CI and a fresh dev MinIO start empty), and `GET /api/health/storage` pings it.
- **Malware scanning** (`src/infrastructure/scanner/`):
  - `MalwareScanner` sends files to ClamAV (clamd `INSTREAM` over TCP, `CLAMAV_HOST` / `CLAMAV_PORT`). Files over 25 MB are not sent.
  - Unset, files are stored unscanned; production logs a warning.
  - `docker compose --profile scan up` starts ClamAV locally.
- **Files** (`src/modules/files/`, tables `files` and `file_folders`):
  - Every stored object has a row: key, purpose, kind, status, original name, type, size, width and height, alt text, WebP copies (`variants`), public flag, folder, `scannedAt`, `legacyUrl`, uploader.
  - **Purposes** (`file-rules.ts`) decide limits, copies and visibility:

    | Purpose | Takes | Visible | Copies |
    |---|---|---|---|
    | `MEDIA` | images 10 MB, PDF 20 MB, video 500 MB | public | WebP 320, 960, 1920 px |
    | `PUBLIC_IMAGE` (logos) | WebP made by the app | public | none |
    | `EMPLOYEE_PHOTO` | WebP made by the app | signed links | 128 px |
    | `EMPLOYEE_DOCUMENT` | images, PDF, Word, Excel, 20 MB | signed links, download as attachment | none |

  - **Types come from the bytes** (`file-types.ts`, `file-type`). Accepted: JPEG, PNG, WebP, GIF, AVIF, HEIC, PDF, MP4, WebM, MOV, DOCX, XLSX, and DOC/XLS (told apart by the name). Never SVG, HTML, scripts or archives, because files are served from the API's own origin.
  - **Status:** `PENDING` (direct upload not confirmed), `SCANNING` (waiting for the scanner), `READY`, `REJECTED` (malware found by a later scan; the object is deleted, the row stays).
  - **`FilesService`:**
    - `createUpload` / `confirm` (direct upload);
    - `store` (bytes the API received: type, size, scan, copies);
    - `storeImage` (images the app made itself, e.g. photos and logos: no scan);
    - `importFromUrl` (step 30; remembers `legacyUrl`);
    - `url(file, { width })`: public link, or a 1-hour signed one; null until READY;
    - `remove(ids)`: rows first (409 while a record uses one), then objects.
  - **Scanner down:** the file is kept as `SCANNING` and the `file-scan` queue (BullMQ, worker in `files-worker.module.ts`) retries for days; no link is given meanwhile. Malware found while uploading is a 422, and nothing is kept.
  - **Public files** are served by `GET /api/public/files/<id>.<ext>` and `/<id>-<width>.webp` (no login): ranges (video), `nosniff`, a year-long `immutable` cache, `Cross-Origin-Resource-Policy: cross-origin`. A new upload is a new file, so a link never changes content.
  - **Nightly cleanup** (`FilesCleanupJob`, 04:00, one instance): deletes files older than a day that are `PENDING`, or are photos, documents or public images nothing points at. Media library files stay until someone deletes them.
- **Media library** (`MediaLibraryService`, `FilesController`, `FileFoldersController`):
  - Direct upload, for any size up to the limit (videos too):
    1. `POST /api/files/uploads` with name, type and exact size returns a PENDING file and a signed PUT link (30 minutes, signed for that exact type and size).
    2. The browser PUTs the bytes straight to storage.
    3. `POST /api/files/:id/confirm` checks the bytes (size, real type), scans them, makes the copies.
  - `POST /api/files` (multipart `files`, up to 10 files of 20 MB, `folderId`): the same checks; if any file is refused, none is kept.
  - `GET /api/files?folderId=|root&kind=&search=&page=&limit=&sortBy=`, `GET /api/files/:id`, `GET /api/files/stats` (count and bytes by kind, folder and locked-folder counts).
  - `PATCH /api/files/:id` (name, alt text, folder), `DELETE /api/files/:id`, `POST /api/files/bulk-delete`.
  - `GET/POST /api/file-folders`, `PATCH /api/file-folders/:id` (rename, move, lock), `DELETE /api/file-folders/:id[?recursive=true]`. Sibling names are unique (case aside); a folder cannot move inside itself.
  - Responses carry `url`, `thumbnailUrl` and `variants: [{ width, url }]`.
- **Moved onto files:**
  - Employee photos: `employees.photoFileId`; the API still returns `photoUrl` and `photoThumbUrl`.
  - Employee documents: `employee_documents.fileId`; the API adds `fileId`, and `url` is null while a file waits for the scanner.
  - Company and branch setting images: the setting value is the file id.
  - Payment method logos: `payment_methods.logoFileId`.
  - `GET /api/public/images/:name` (step 07) is replaced by `/api/public/files/…`.
  - The migration moved existing rows over, keeping their objects (a dev database had none).
- **Permissions added:** `files:read`, `files:write`, `files:delete`, `files:locked`. On a fresh seed, the demo Store Manager gets read and write; existing roles get them through `/api/roles`.
- **Audit:** `File` and `FileFolder` entries (created, renamed, moved, locked, deleted).

## Mapping
| Laravel | NestJS |
|---|---|
| `media` (Spatie: `model_type`, `model_id`, `collection_name`, `disk`, `file_name`, `custom_properties.alt_text`) | `files` (`purpose`, `key`, `originalName`, `altText`); the owning record keeps the `fileId` |
| `media_folders` (`name`, `parent_id`, locked in the frontend) | `file_folders` (`name`, `parentId`, `isLocked`) |
| `attachments` | per-module `fileId` columns (no polymorphic table) |
| `upload-medias/{folderId?}` | `POST /api/files?folderId=` |
| `upload-medias-chunk/{folderId?}`, `*-price-document-chunk` (`ChunkedUploadService`) | `POST /api/files/uploads` + PUT to storage + `POST /api/files/:id/confirm` |
| CDN URL rewriting (`ReplaceCdnUrl`) | `PUBLIC_API_URL` links to `/api/public/files`; put a CDN in front of that path |

## Decisions
- ⭐ **Direct uploads replace chunking.** One signed PUT takes up to 5 GB, so no multipart upload is needed. The signature fixes the type and size, and `confirm` reads the first 64 KB to check the real type.
- ⭐ **Folder lock: a permission, not a PIN.** The frontend opens locked folders with a shared master PIN. Here a locked folder, and everything below it, shows its files only to holders of `files:locked`, and only they lock or unlock. Locking is about browsing: media files are public, so anyone given a link can still open it. ⚠️ Owner decision if a PIN is still wanted (it would be hashed, rate-limited, and every unlock audited).
- ⭐ **ClamAV, failing closed.** Nothing without a scan gets a link while the scanner is set up but down. Files over 25 MB (videos) are not scanned: they are media that staff upload.
- **Public files go through the API, not a public bucket.** The bucket stays private; one route serves public files with headers we control. In production, put the CDN in front of `/api/public/files`.
- **`MINIO_PUBLIC_URL`** is needed when browsers cannot reach `MINIO_ENDPOINT` (an internal host name). The bucket must allow CORS `PUT` from the admin origin for direct uploads; MinIO allows any origin unless `MINIO_API_CORS_ALLOW_ORIGIN` is set.
- **Images the app makes are not scanned** (photos, logos): sharp has already decoded and re-encoded them.
- **HEIC and AVIF are kept as uploaded**, and copies are made where sharp can read them. GIFs get no copies, because they may move.
- **Names are cleaned** (no folders, no control characters, at most 200 characters) and downloads use them through `Content-Disposition`.

## Tests
- **Unit tests:**
  - File types from bytes (refuses SVG, HTML, programs, archives; DOC/XLS by name); name cleaning.
  - Purpose rules; variant naming and picking; ClamAV replies; folder locks (inherited, cycles in bad data).
  - `FilesService` on an in-memory disk: copies made; type refused with nothing stored; malware refused (422) and deleted; scanner down → `SCANNING` and queued, then scanned; a later scan → `REJECTED`; app images unscanned; 409 while in use.
  - Employee photos through `FilesService` (create, replace, remove, rollback).
- **E2e** (`test/files.e2e-spec.ts`):
  - Signed upload → PUT to MinIO → confirm → public link with ranges, cache and CORP; a 320 px copy.
  - Bytes that are not what was announced are refused at confirm and deleted; SVG and oversized files are refused before any upload; confirm before the upload is a 409.
  - Multipart upload of several files; one bad file keeps none.
  - Folders: unique names, lock needs `files:locked`, locked contents hidden (below it too), recursive delete removes the objects.
  - Bulk delete removes the objects and the links stop working; it needs `files:delete`.
  - Private files are never served publicly; their signed links download as attachments.
  - The cleanup finds old pending and orphaned files, and leaves media and new files.
  - Step 06 and 07 e2e (documents, photos, logos) pass on the new storage.

## Done when
- [x] Employee photos (step 05) use `FilesService`.
- [x] The step 30 migration can copy every Spatie `media` row into `files` (`FilesService.importFromUrl`, keeping the old URL in `legacyUrl` for redirects).

## Frontend screens (checked 2026-12-02)
_Frontend work: the API for each item is built and tested._
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] **New** `general/media`: wire folders to `/file-folders` and files to `/files`. Locked folders come back with `locked: true` and `canOpen`; replace the master PIN prompt with the permission (see Decisions).
- [x] File types the media screen shows: image, PDF, video; stats by type, size and folder count (`GET /files/stats`).
- [ ] Media upload: use `POST /files/uploads` → PUT → `POST /files/:id/confirm` (shows progress, handles videos), or `POST /files` for small files.

- [x] ⭐ Scan uploads for malware (ClamAV in its own container) before they are stored: employee documents, price documents, chat media and storefront form attachments come from outside. A file that fails the scan is refused; a scanner outage queues the file as "pending scan" instead of accepting it unchecked.

- [x] Employee documents (step 06) are stored in MinIO by `fileKey` with their name, type and size: move them onto the files library (a file id), keeping the content-type check and the download-as-attachment links.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (8)

- [x] `POST /api/admin/ecommerce/folder-create` (MediaController@folderCreate) → POST /api/file-folders
- [x] `GET /api/admin/ecommerce/media-folders` (MediaController@allFolders) → GET /api/file-folders
- [x] `GET /api/admin/ecommerce/medias` (MediaController@allMedias) → GET /api/files
- [x] `PATCH /api/admin/ecommerce/medias/alt-text/{media}` (MediaController@updateAltText) → PATCH /api/files/:id
- [x] `POST /api/admin/ecommerce/medias/bulk-delete` (MediaController@bulkDelete) → POST /api/files/bulk-delete
- [x] `DELETE /api/admin/ecommerce/medias/{media}` (MediaController@delete) → DELETE /api/files/:id
- [x] `POST /api/admin/ecommerce/upload-medias-chunk/{folderId?}` (MediaController@uploadMediaChunk) → replaced by POST /api/files/uploads + PUT + POST /api/files/:id/confirm
- [x] `POST /api/admin/ecommerce/upload-medias/{folderId?}` (MediaController@updateMedia) → POST /api/files?folderId=

### Tables (3)

- [x] `attachments`: Pos/Attachment/Attachment → replaced by per-module fileId columns (step 30 moves each row to its owner)
- [x] `media` → files
- [x] `media_folders`: Ecommerce/MediaFolder/MediaFolder → file_folders

### Permissions (7)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `bulk_delete_medias` → `files:delete`
- [x] `create_media_alt_text` → `files:write`
- [x] `create_media_folders` → `files:write`
- [x] `delete_medias` → `files:delete`
- [x] `update_medias` → `files:write`
- [x] `upload_medias_video` → `files:write`
- [x] `view_medias` → `files:read`

</details>
