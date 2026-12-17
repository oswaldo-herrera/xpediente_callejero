// Función de Vercel (/api/pautas): seguimiento de publicaciones pautadas en
// Facebook y YouTube. Responde a administradores y a quien tenga el módulo Pautas.
//
// POST /api/pautas { accion: 'lista' }                 → pautas guardadas
// POST /api/pautas { accion: 'recientes' }             → últimos videos de la página y del canal
// POST /api/pautas { accion: 'agregar', url }          → agrega una pauta a partir de su link
// POST /api/pautas { accion: 'datos', id }             → cifras y comentarios en vivo
// POST /api/pautas { accion: 'borrar', id }
//
// Variables del servidor: SUPABASE_SERVICE_ROLE_KEY, FACEBOOK_PAGE_ID,
// FACEBOOK_PAGE_TOKEN, YOUTUBE_API_KEY
import { createClient } from '@supabase/supabase-js'

const FB = 'https://graph.facebook.com/v21.0/'
const CANAL_YOUTUBE = '@xpedientecallejero'
const CADA_MEDICION = 10 * 60 * 1000 // guarda una medición en el historial cada 10 min como máximo
const MAX_HISTORIAL = 500

const responder = (res, status, data) => {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(data))
}

const leerJson = async req => {
  if (req.body && typeof req.body === 'object') return req.body
  let raw = ''
  for await (const chunk of req) raw += chunk
  try { return JSON.parse(raw || '{}') } catch { return {} }
}

const fb = async (ruta, params = {}) => {
  const q = new URLSearchParams({ ...params, access_token: process.env.FACEBOOK_PAGE_TOKEN })
  const r = await fetch(`${FB}${ruta}?${q}`)
  const json = await r.json()
  if (json.error) throw new Error(`Facebook: ${json.error.message}`)
  return json
}

const yt = async (ruta, params) => {
  const q = new URLSearchParams({ ...params, key: process.env.YOUTUBE_API_KEY })
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${ruta}?${q}`)
  const json = await r.json()
  if (json.error) throw new Error(`YouTube: ${json.error.message}`)
  return json
}

const titulo = t => (t || '').split('\n').map(l => l.trim()).find(Boolean)?.slice(0, 160) || 'Publicación sin texto'

// Igual que youtubeId de src/data.js
const youtubeId = url => (url || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|studio\.youtube\.com\/video\/)([\w-]{11})/)?.[1]

// Saca el id del video de Facebook de los distintos links que da Facebook
export async function facebookId(url, intento = 0) {
  const pagina = process.env.FACEBOOK_PAGE_ID
  if (/^\d{8,}$/.test(url)) return url
  const directo = url.match(/(?:\/reel\/|\/videos\/(?:[^/?#]+\/)?|[?&]v=)(\d{8,})/)?.[1]
  if (directo) return directo
  // Link de estadísticas (content_id) o de publicación (/posts/123…): se busca el video adjunto
  const post = url.match(/[?&]content_id=(\d{8,})/)?.[1] || url.match(/\/posts\/(\d{8,})/)?.[1] || url.match(/[?&]story_fbid=(\d{8,})/)?.[1]
  if (post) {
    const p = await fb(`${pagina}_${post}`, { fields: 'attachments{target,media_type}' })
    const a = p.attachments?.data?.[0]
    // Si es video se siguen sus métricas de video; si es foto o texto, la publicación
    return a?.target?.id && /video/.test(a.media_type || '') ? a.target.id : `${pagina}_${post}`
  }
  // Links cortos (facebook.com/share/…, fb.watch/…): se sigue la redirección
  if (intento === 0 && /facebook\.com\/share\/|fb\.watch\/|fb\.me\//.test(url)) {
    const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null)
    if (r?.url && r.url !== url) return facebookId(r.url, 1)
  }
  return null
}

// ─── Facebook ────────────────────────────────────────────────────────────────

async function infoFacebook(id) {
  const v = await fb(id, { fields: 'id,description,title,created_time,permalink_url,picture,length,post_id' })
  return {
    // El campo title suele traer el nombre del archivo subido; el texto de la publicación es mejor
    titulo: titulo(v.description || (/\.(mp4|mov|m4v|avi|webm)$/i.test(v.title || '') ? '' : v.title)),
    imagen: v.picture || null,
    publicado: v.created_time,
    url: v.permalink_url ? new URL(v.permalink_url, 'https://www.facebook.com').href : `https://www.facebook.com/reel/${id}`,
    duracion: v.length || null,
    texto: v.description || '',
    postId: v.post_id ? `${process.env.FACEBOOK_PAGE_ID}_${v.post_id}` : null,
  }
}

const enMinusculas = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k.toLowerCase(), v]))

// Publicación con foto o solo texto (id con forma página_publicación)
const TIPOS = ['like', 'love', 'haha', 'wow', 'sad', 'angry', 'care']
const NOMBRE_TIPO = { sad: 'sorry', angry: 'anger' }
const esPublicacion = id => id.includes('_')

async function infoPublicacion(id) {
  const p = await fb(id, { fields: 'message,created_time,permalink_url,full_picture' })
  return { titulo: titulo(p.message), imagen: p.full_picture || null, publicado: p.created_time, url: p.permalink_url, texto: p.message || '' }
}

async function datosPublicacion(id) {
  const campos = ['shares', 'reactions.summary(true).limit(0)', ...TIPOS.map(t => `reactions.type(${t.toUpperCase()}).summary(true).limit(0).as(r_${t})`)]
  const [info, p, coms] = await Promise.all([
    infoPublicacion(id),
    fb(id, { fields: campos.join(',') }),
    fb(`${id}/comments`, { filter: 'stream', order: 'reverse_chronological', limit: '100', summary: 'true', fields: 'id,message,created_time,from{name},like_count,comment_count,parent{id}' }),
  ])
  const reacciones = Object.fromEntries(TIPOS.map(t => [`reaction_${NOMBRE_TIPO[t] || t}`, p[`r_${t}`]?.summary?.total_count || 0]))
  const comentarios = (coms.data || []).map(c => ({
    id: c.id, autor: c.from?.name || 'Usuario de Facebook', texto: c.message || '', fecha: c.created_time,
    likes: c.like_count || 0, respuestas: c.comment_count || 0, es_respuesta: !!c.parent,
  }))
  return {
    info,
    cifras: {
      reproducciones: null, repeticiones: null, promedio: null, tiempoTotal: null,
      reacciones: p.reactions?.summary?.total_count || 0,
      comentarios: coms.summary?.total_count ?? comentarios.length,
      compartidos: p.shares?.count || 0,
    },
    reacciones,
    retencion: [],
    comentarios,
    comentariosVisibles: coms.summary?.total_count ?? comentarios.length,
  }
}

export async function datosFacebook(id) {
  if (esPublicacion(id)) return datosPublicacion(id)
  const [info, ins, coms] = await Promise.all([
    infoFacebook(id),
    fb(`${id}/video_insights`).catch(() => ({ data: [] })),
    fb(`${id}/comments`, { filter: 'stream', order: 'reverse_chronological', limit: '100', summary: 'true', fields: 'id,message,created_time,from{name},like_count,comment_count,parent{id}' }),
  ])
  // Contadores en vivo de la publicación (las estadísticas de video llegan con retraso)
  const vivo = info.postId ? await fb(info.postId, { fields: 'shares,reactions.summary(true).limit(0),comments.summary(true).limit(0)' }).catch(() => null) : null
  const m = Object.fromEntries(ins.data.map(x => [x.name, x.values?.[0]?.value]))
  const acciones = enMinusculas(m.post_video_social_actions ?? m.total_video_stories_by_action_type)
  const reacciones = enMinusculas(m.post_video_likes_by_reaction_type ?? m.total_video_reactions_by_type_total)
  const retencion = m.post_video_retention_graph ?? m.total_video_retention_graph
  const comentarios = (coms.data || []).map(c => ({
    id: c.id, autor: c.from?.name || 'Usuario de Facebook', texto: c.message || '', fecha: c.created_time,
    likes: c.like_count || 0, respuestas: c.comment_count || 0, es_respuesta: !!c.parent,
  }))
  return {
    info,
    cifras: {
      reproducciones: m.fb_reels_total_plays ?? m.total_video_views ?? null,
      repeticiones: m.fb_reels_replay_count ?? null,
      promedio: (m.post_video_avg_time_watched ?? m.total_video_avg_time_watched ?? 0) / 1000 || null,
      tiempoTotal: (m.post_video_view_time ?? m.total_video_view_total_time ?? 0) / 1000 || null,
      reacciones: vivo?.reactions?.summary?.total_count ?? Object.values(reacciones).reduce((a, b) => a + b, 0),
      comentarios: Math.max(vivo?.comments?.summary?.total_count ?? 0, acciones.comment ?? 0, coms.summary?.total_count ?? comentarios.length),
      compartidos: vivo?.shares?.count ?? acciones.share ?? null,
      seguidores: m.post_video_followers ?? null,
    },
    reacciones,
    retencion: retencion ? Object.entries(retencion).map(([s, v]) => ({ s: Number(s), v })).sort((a, b) => a.s - b.s) : [],
    comentarios,
    comentariosVisibles: coms.summary?.total_count ?? comentarios.length,
  }
}

export async function recientesFacebook() {
  const pagina = process.env.FACEBOOK_PAGE_ID
  const r = await fb(`${pagina}/posts`, { limit: '20', fields: 'message,created_time,full_picture,attachments{target,media_type}' })
  const out = []
  for (const p of r.data) {
    const a = p.attachments?.data?.[0]
    if (!a?.target?.id || !/video/.test(a.media_type || '')) continue
    out.push({ red: 'facebook', pub_id: a.target.id, titulo: titulo(p.message), publicado: p.created_time, imagen: p.full_picture || null })
  }
  return out
}

// ─── YouTube ─────────────────────────────────────────────────────────────────

async function infoYoutube(id) {
  const r = await yt('videos', { part: 'snippet,statistics,contentDetails', id })
  const v = r.items?.[0]
  if (!v) throw new Error('YouTube no encontró ese video.')
  const s = v.statistics
  return {
    info: {
      titulo: titulo(v.snippet.title),
      imagen: v.snippet.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
      publicado: v.snippet.publishedAt,
      url: `https://www.youtube.com/watch?v=${id}`,
      texto: v.snippet.description || '',
    },
    cifras: {
      reproducciones: Number(s.viewCount || 0),
      reacciones: Number(s.likeCount || 0),
      comentarios: Number(s.commentCount || 0),
    },
  }
}

export async function datosYoutube(id) {
  const [base, hilos] = await Promise.all([
    infoYoutube(id),
    yt('commentThreads', { part: 'snippet,replies', videoId: id, maxResults: '100', order: 'time', textFormat: 'plainText' })
      .catch(() => ({ items: [] })), // si el video tiene comentarios desactivados
  ])
  const comentarios = []
  for (const h of hilos.items || []) {
    const c = h.snippet.topLevelComment.snippet
    comentarios.push({ id: h.id, autor: c.authorDisplayName, texto: c.textDisplay, fecha: c.publishedAt, likes: c.likeCount || 0, respuestas: h.snippet.totalReplyCount || 0, es_respuesta: false })
    for (const r of h.replies?.comments || []) {
      const s = r.snippet
      comentarios.push({ id: r.id, autor: s.authorDisplayName, texto: s.textDisplay, fecha: s.publishedAt, likes: s.likeCount || 0, respuestas: 0, es_respuesta: true })
    }
  }
  return { ...base, reacciones: {}, retencion: [], comentarios, comentariosVisibles: base.cifras.comentarios }
}

export async function recientesYoutube() {
  const canal = await yt('channels', { part: 'contentDetails', forHandle: process.env.YOUTUBE_CANAL || CANAL_YOUTUBE })
  const subidos = canal.items?.[0]?.contentDetails?.relatedPlaylists?.uploads
  if (!subidos) return []
  const r = await yt('playlistItems', { part: 'snippet', playlistId: subidos, maxResults: '20' })
  return r.items.map(i => ({
    red: 'youtube', pub_id: i.snippet.resourceId.videoId, titulo: titulo(i.snippet.title),
    publicado: i.snippet.publishedAt, imagen: i.snippet.thumbnails?.medium?.url || null,
  }))
}

// ─── Handler ─────────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !llave) return responder(res, 500, { mensaje: 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor.' })
  const db = createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false } })

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  const { data: quien } = token ? await db.auth.getUser(token) : { data: null }
  if (!quien?.user) return responder(res, 401, { mensaje: 'Inicia sesión de nuevo.' })
  const { data: esAdmin } = await db.from('admins').select('user_id').eq('user_id', quien.user.id).maybeSingle()
  const { data: miembro } = esAdmin ? { data: null } : await db.from('equipo').select('modulos').eq('user_id', quien.user.id).maybeSingle()
  if (!esAdmin && !miembro?.modulos?.includes('pautas')) return responder(res, 403, { mensaje: 'No tienes permiso para el módulo Pautas.' })
  if (req.method !== 'POST') return responder(res, 405, { mensaje: 'Método no permitido.' })

  const body = await leerJson(req)
  try {
    if (body.accion === 'lista') {
      const { data, error } = await db.from('pautas').select('id, red, pub_id, url, titulo, imagen, publicado, created_at').order('created_at', { ascending: false })
      if (error) throw new Error(/relation|does not exist|schema cache/i.test(error.message) ? 'Falta correr supabase/15_pautas.sql en Supabase.' : error.message)
      return responder(res, 200, { pautas: data })
    }

    if (body.accion === 'recientes') {
      const [f, y] = await Promise.all([
        process.env.FACEBOOK_PAGE_TOKEN ? recientesFacebook().catch(() => []) : [],
        process.env.YOUTUBE_API_KEY ? recientesYoutube().catch(() => []) : [],
      ])
      const todos = [...f, ...y].sort((a, b) => new Date(b.publicado) - new Date(a.publicado))
      return responder(res, 200, { recientes: todos })
    }

    if (body.accion === 'agregar') {
      const link = String(body.url || '').trim()
      let red = body.red, pubId = body.pub_id
      if (!pubId) {
        if (youtubeId(link)) { red = 'youtube'; pubId = youtubeId(link) }
        else if (/facebook\.com|fb\.watch|^\d{8,}$/.test(link)) { red = 'facebook'; pubId = await facebookId(link) }
        else return responder(res, 400, { mensaje: 'Pega un link de Facebook o de YouTube.' })
        if (!pubId) return responder(res, 400, { mensaje: 'No reconocí ese link de Facebook. Abre el reel o video y usa «Copiar enlace».' })
      }
      if (!['facebook', 'youtube'].includes(red)) return responder(res, 400, { mensaje: 'Red no válida.' })
      const info = red === 'facebook' ? await (esPublicacion(pubId) ? infoPublicacion(pubId) : infoFacebook(pubId)) : (await infoYoutube(pubId)).info
      const { data, error } = await db.from('pautas').upsert({
        red, pub_id: pubId, url: info.url, titulo: info.titulo, imagen: info.imagen, publicado: info.publicado, creado_por: quien.user.id,
      }, { onConflict: 'red,pub_id' }).select('id, red, pub_id, url, titulo, imagen, publicado, created_at').single()
      if (error) throw new Error(error.message)
      return responder(res, 200, { pauta: data })
    }

    if (body.accion === 'datos' || body.accion === 'borrar') {
      const { data: p, error } = await db.from('pautas').select('*').eq('id', body.id).maybeSingle()
      if (error) throw new Error(error.message)
      if (!p) return responder(res, 404, { mensaje: 'Esa pauta ya no existe.' })

      if (body.accion === 'borrar') {
        const { error: e } = await db.from('pautas').delete().eq('id', p.id)
        if (e) throw new Error(e.message)
        return responder(res, 200, { ok: true })
      }

      const d = p.red === 'facebook' ? await datosFacebook(p.pub_id) : await datosYoutube(p.pub_id)
      // Historial para ver cómo crece la pauta
      let historial = Array.isArray(p.historial) ? p.historial : []
      const ultima = historial.at(-1)
      if (!ultima || Date.now() - new Date(ultima.t).getTime() >= CADA_MEDICION) {
        const { reproducciones, reacciones, comentarios, compartidos } = d.cifras
        historial = [...historial, { t: new Date().toISOString(), reproducciones, reacciones, comentarios, compartidos }].slice(-MAX_HISTORIAL)
      }
      await db.from('pautas').update({ historial, titulo: d.info.titulo, imagen: d.info.imagen, url: d.info.url }).eq('id', p.id)
      return responder(res, 200, { ...d, red: p.red, historial })
    }

    return responder(res, 400, { mensaje: 'Acción no válida.' })
  } catch (e) {
    return responder(res, 500, { mensaje: e.message })
  }
}
