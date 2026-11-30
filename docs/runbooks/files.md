# Files (photos, identity documents, receipts, lesson PDFs)

Background: ADR-031 in [DECISIONS.md](../DECISIONS.md).

## The path of a file

1. **Upload** (`POST /api/files`, multipart): the API checks who may upload that
   kind of file for that branch, reads the real type **from the bytes** (JPEG,
   PNG, WebP, PDF only; photos must be images), stores it under a random name
   in the **private** bucket and records it as `pending`.
2. **Inspection** (worker, queue `files`): the bytes must still match the type;
   images are decoded and re-encoded (removes GPS/camera metadata and anything
   hidden after the picture); PDFs are structurally parsed in an isolated thread
   with a deadline, heap and decompression allocation limits. Escaped names and compressed objects are
   checked for scripts, actions, forms, attachments and external links. Accepted
   documents are re-serialized to remove trailing payloads. Interactive PDFs
   must be printed to a plain PDF before uploading. ClamAV scans it when
   configured. Result: `clean`, or `failed` /
   `infected` and the object is deleted.
3. **Download** (`GET /api/files/:id/url`): only for `clean` files, only for
   people the database lets see the row that uses the file (a parent sees their
   child's photo, a teacher their class's lesson PDFs, an accountant receipts).
   The answer is a link valid for **60 seconds**. Opening an identity document,
   birth certificate or receipt is written to the audit log.

Nothing is ever served from a public folder and no file is ever shown inline in
the application's own origin.

## Configuration

| Setting                                                              | Local                                  | Production                                                                                                 |
| -------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `FILE_STORAGE`                                                       | `fs` (default)                         | `s3` (**required** — the API refuses to start otherwise)                                                   |
| `FILE_STORAGE_DIR`                                                   | `./.data/files` (git-ignored, private) | —                                                                                                          |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | —                                      | a bucket with **all public access blocked**, server-side encryption on, versioning on; a key limited to it |
| `S3_ENDPOINT`                                                        | —                                      | set for R2 / Spaces / other S3-compatible stores; omit for AWS                                             |
| `CLAMAV_HOST`, `CLAMAV_PORT` (worker)                                | unset                                  | recommended: a `clamav/clamav` container on the private network                                            |
| `REDIS_KEY_PREFIX`                                                   | `fk`                                   | the same value on API and worker (they share the queues)                                                   |

Both the API and the worker need the storage settings. The Docker Compose stack
uses an S3 stand-in (`s3` service) so it runs anywhere; production replaces it
with the real bucket. Bucket lifecycle: keep noncurrent versions 30 days.

## Operations

- **A file stays `pending`**: the worker is down or Redis lost the job. Restart
  the worker; uploads made while it was down are processed when it is back (jobs
  are retried 4 times with back-off, then the file is marked `failed`).
- **A file is `failed`**: it was not a valid image/PDF, or contained active
  content. Ask for a new scan/photo.
- **Deleting**: `DELETE /api/files/:id` (managers) hides the file at once; the
  object is kept for the backup/retention window.
