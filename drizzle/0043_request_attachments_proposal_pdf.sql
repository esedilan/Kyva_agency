-- 0043: Adjuntos en solicitudes + PDF en propuestas.
--
-- Las solicitudes aceptan hasta 5 archivos de contexto (imagen, video
-- o PDF) que complementan la descripción; las propuestas aceptan 1 PDF
-- extra del profesional. Los bytes viven como blobs con clave
-- imposible de adivinar (igual que las imágenes del chat y los
-- documentos de KYVA CONNECT): la tabla solo guarda metadatos y la
-- clave del blob. Los archivos se validan por magic bytes contra su
-- MIME declarado antes de guardarse (decodeImageUpload /
-- decodeVideoUpload / decodeDocumentUpload en server/src/actions.ts).
--
-- request_attachments.kind es "image" | "video" | "pdf" (enum a nivel
-- de aplicación, sin CHECK en SQLite). Borrar una solicitud no se hace
-- en cascada aquí: las solicitudes se eliminan con soft-delete
-- (status = "removed"), así que sus adjuntos y propuestas quedan
-- intactos como historial.
CREATE TABLE IF NOT EXISTS `request_attachments` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `request_id` integer NOT NULL REFERENCES `requests`(`id`),
  `user_id` integer NOT NULL REFERENCES `users`(`id`),
  `kind` text DEFAULT '' NOT NULL,
  `file_name` text DEFAULT '' NOT NULL,
  `mime_type` text DEFAULT '' NOT NULL,
  `size_bytes` integer DEFAULT 0 NOT NULL,
  `blob_key` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `request_attachments_request_idx` ON `request_attachments` (`request_id`);
--> statement-breakpoint
ALTER TABLE `proposals` ADD COLUMN `pdf_blob_key` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `proposals` ADD COLUMN `pdf_file_name` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `proposals` ADD COLUMN `pdf_mime_type` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `proposals` ADD COLUMN `pdf_size_bytes` integer DEFAULT 0 NOT NULL;
