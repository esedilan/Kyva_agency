-- 0044: Soft-delete para proyectos de profesionales (services).
--
-- Un proyecto eliminado sale del marketplace y de la lista del dueño,
-- pero sus contratos, conversaciones y reseñas siguen funcionando a
-- través de la fila (deleted_at + active=false). Las listas públicas
-- ya filtran active=true, así que no hace falta tocar 15 queries.
ALTER TABLE `services` ADD COLUMN `deleted_at` INTEGER;
