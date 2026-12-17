-- ════════════════════════════════════════════════════════════════════════════
-- Xpediente Callejero · Miniatura de la publicación en los comentarios
-- Ejecutar completo en Supabase → SQL Editor → New query → Run
--
-- Facebook (y después Instagram) da la foto de cada publicación; se guarda aquí
-- para mostrarla en miniatura junto a cada comentario. YouTube no la necesita
-- (su miniatura sale del id del video).
-- ════════════════════════════════════════════════════════════════════════════

alter table public.comentarios add column if not exists publicacion_imagen text;
