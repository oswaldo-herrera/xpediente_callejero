-- ════════════════════════════════════════════════════════════════════════════
-- Xpediente Callejero · Registro de denuncias ciudadanas
-- Ejecutar completo en Supabase → SQL Editor → New query → Run
-- Requiere 12_permisos_modulos.sql (usa public.puede()).
--
-- Cada vez que alguien presiona «Realizar denuncia» en el sitio se guarda aquí,
-- además de abrirse WhatsApp. El público solo puede AGREGAR denuncias; no puede
-- leerlas. En el panel las ven los administradores y quien tenga el módulo
-- Denuncias marcado en Usuarios.
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists public.denuncias (
  id          uuid primary key default gen_random_uuid(),
  municipio   text not null check (char_length(municipio) <= 80),
  tipo        text not null check (char_length(tipo) <= 80),
  descripcion text not null check (char_length(descripcion) between 1 and 5000),
  ubicacion   text check (char_length(ubicacion) <= 60),
  anonimo     boolean not null default true,
  contacto    text check (char_length(contacto) <= 200),
  archivos    text[] not null default '{}' check (cardinality(archivos) <= 3),
  estado      text not null default 'nueva'
              check (estado in ('nueva', 'revisada', 'expediente', 'descartada')),
  notas       text,
  created_at  timestamptz not null default now()
);

create index if not exists denuncias_fecha on public.denuncias (created_at desc);

alter table public.denuncias enable row level security;

-- El público (sin sesión) puede registrar una denuncia nueva, y nada más
drop policy if exists "público registra denuncias" on public.denuncias;
create policy "público registra denuncias" on public.denuncias
  for insert to anon, authenticated
  with check (estado = 'nueva' and notas is null);

-- El equipo con permiso las ve, cambia su estado y las borra
drop policy if exists "equipo ve denuncias" on public.denuncias;
create policy "equipo ve denuncias" on public.denuncias
  for select to authenticated using (public.puede('denuncias'));

drop policy if exists "equipo actualiza denuncias" on public.denuncias;
create policy "equipo actualiza denuncias" on public.denuncias
  for update to authenticated using (public.puede('denuncias')) with check (public.puede('denuncias'));

drop policy if exists "equipo borra denuncias" on public.denuncias;
create policy "equipo borra denuncias" on public.denuncias
  for delete to authenticated using (public.puede('denuncias'));
