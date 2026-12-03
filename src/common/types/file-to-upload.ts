/** A file of a multipart upload, as Multer keeps it in memory. */
export interface FileToUpload {
  buffer: Buffer;
  /** As sent; Multer reads it as latin1 (browsers send UTF-8). */
  originalname: string;
  /** What the browser claimed; never trusted. */
  mimetype: string;
  size: number;
}
