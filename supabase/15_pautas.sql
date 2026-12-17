-- ════════════════════════════════════════════════════════════════════════════
-- Xpediente Callejero · Pautas (publicaciones que se están promocionando)
-- Ejecutar completo en Supabase → SQL Editor → New query → Run
-- Requiere 12_permisos_modulos.sql (usa public.puede()).
--
-- Cada fila es una publicación de Facebook o YouTube que el equipo quiere seguir.
-- Las cifras se consultan en vivo en /api/pautas; aquí solo se guarda la lista y
-- un historial de mediciones para ver cómo crece. Lo ven los administradores y
-- quien tenga el módulo Pautas marcado en Usuarios. Solo la función del servidor
-- escribe en esta tabla.
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists public.pautas (
  id          uuid primary key default gen_random_uuid(),
  red         text not null check (red in ('facebook', 'youtube')),
  pub_id      text not null,
  url         text,
  titulo      text,
  imagen      text,
  publicado   timestamptz,
  historial   jsonb not null default '[]',
  creado_por  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (red, pub_id)
);

alter table public.pautas enable row level security;

drop policy if exists "equipo ve pautas" on public.pautas;
create policy "equipo ve pautas" on public.pautas
  for select to authenticated using (public.puede('pautas'));
