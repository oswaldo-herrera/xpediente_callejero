// Función de Vercel (/api/comentarios): trae los comentarios de las redes y los
// guarda en la tabla comentarios. Solo responde a administradores.
//
// POST /api/comentarios { accion: 'sincronizar' }  → actualiza todas las redes conectadas
// POST /api/comentarios { accion: 'personajes' }   → ranking de personajes en YouTube
//
// Variables del servidor (nunca en la página):
//   SUPABASE_SERVICE_ROLE_KEY, YOUTUBE_API_KEY, YOUTUBE_CANAL (opcional, @usuario del canal)
import { createClient } from '@supabase/supabase-js'

const CANAL_YOUTUBE = '@xpedientecallejero'
const MAX_PAGINAS = 30 // 100 hilos por página

const responder = (res, status, data) => {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(data))
}

const yt = async (ruta, params) => {
  const q = new URLSearchParams({ ...params, key: process.env.YOUTUBE_API_KEY })
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${ruta}?${q}`)
  const json = await r.json()
  if (json.error) throw new Error(`YouTube: ${json.error.message}`)
  return json
}

const leerJson = async req => {
  if (req.body && typeof req.body === 'object') return req.body
  let raw = ''
  for await (const chunk of req) raw += chunk
  try { return JSON.parse(raw || '{}') } catch { return {} }
}

// Igual que youtubeId de src/data.js
const youtubeId = url => (url || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|studio\.youtube\.com\/video\/)([\w-]{11})/)?.[1]

// Ranking de personajes: suma vistas, me gusta y comentarios de los videos de YouTube
// ligados a sus notas (video_url, video_movil_url o link_url de la tabla noticias)
export async function personajesYoutube(db) {
  const { data: notas, error } = await db.from('noticias').select('personaje, video_url, video_movil_url, link_url')
  if (error) throw new Error(error.message)
  const dueno = new Map() // id de video → personaje
  for (const n of notas) {
    for (const u of [n.video_url, n.video_movil_url, n.link_url]) {
      const id = youtubeId(u)
      if (id && !dueno.has(id)) dueno.set(id, n.personaje)
    }
  }
  const ids = [...dueno.keys()]
  const porPersonaje = new Map()
  for (let i = 0; i < ids.length; i += 50) {
    const r = await yt('videos', { part: 'statistics', id: ids.slice(i, i + 50).join(',') })
    for (const v of r.items) {
      const clave = dueno.get(v.id)
      const p = porPersonaje.get(clave) || { personaje: clave, videos: 0, vistas: 0, likes: 0, comentarios: 0 }
      p.videos++
      p.vistas += Number(v.statistics.viewCount || 0)
      p.likes += Number(v.statistics.likeCount || 0)
      p.comentarios += Number(v.statistics.commentCount || 0)
      porPersonaje.set(clave, p)
    }
  }
  return [...porPersonaje.values()].sort((a, b) => b.vistas - a.vistas)
}

// Todos los comentarios del canal (hilos + respuestas) con el título de cada video
export async function comentariosYoutube() {
  const handle = process.env.YOUTUBE_CANAL || CANAL_YOUTUBE
  const { items: [canal] = [] } = await yt('channels', { part: 'id,statistics', forHandle: handle })
  if (!canal) throw new Error(`YouTube: no se encontró el canal ${handle}`)

  const hilos = []
  let pageToken
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const r = await yt('commentThreads', { part: 'snippet,replies', maxResults: 100, order: 'time', allThreadsRelatedToChannelId: canal.id, ...(pageToken ? { pageToken } : {}) })
    hilos.push(...r.items)
    pageToken = r.nextPageToken
    if (!pageToken) break
  }

  // Títulos de los videos (de 50 en 50)
  const ids = [...new Set(hilos.map(h => h.snippet.videoId).filter(Boolean))]
  const titulos = new Map()
  for (let i = 0; i < ids.length; i += 50) {
    const r = await yt('videos', { part: 'snippet', id: ids.slice(i, i + 50).join(',') })
    for (const v of r.items) titulos.set(v.id, v.snippet.title)
  }

  const fila = (c, videoId, esRespuesta, respuestas = 0) => ({
    id: `youtube:${c.id}`,
    red: 'youtube',
    publicacion_id: videoId,
    publicacion_titulo: titulos.get(videoId) || 'Video',
    publicacion_url: `https://www.youtube.com/watch?v=${videoId}`,
    autor: c.snippet.authorDisplayName,
    texto: c.snippet.textOriginal || '',
    fecha: c.snippet.publishedAt,
    likes: c.snippet.likeCount || 0,
    respuestas,
    es_respuesta: esRespuesta,
    del_canal: c.snippet.authorChannelId?.value === canal.id,
    sincronizado_at: new Date().toISOString(),
  })

  const filas = []
  for (const h of hilos) {
    const videoId = h.snippet.videoId
    filas.push(fila(h.snippet.topLevelComment, videoId, false, h.snippet.totalReplyCount || 0))
    for (const r of h.replies?.comments || []) filas.push(fila(r, videoId, true))
  }
  return { filas, estadisticas: canal.statistics }
}

// ─── Facebook ────────────────────────────────────────────────────────────────
// Token permanente de la página (FACEBOOK_PAGE_TOKEN) y su id (FACEBOOK_PAGE_ID)
const FB = 'https://graph.facebook.com/v21.0/'
const FB_MAX_PAGINAS = 10 // 50 publicaciones por página → últimas 500 publicaciones

const fb = async url => {
  const r = await fetch(url)
  const json = await r.json()
  if (json.error) throw new Error(`Facebook: ${json.error.message}`)
  return json
}

// Título corto a partir del texto de la publicación (la primera línea)
const tituloFb = m => {
  const linea = (m || '').split('\n').map(s => s.trim()).find(Boolean) || 'Publicación'
  return linea.length > 120 ? `${linea.slice(0, 117)}…` : linea
}

export async function comentariosFacebook() {
  const pagina = process.env.FACEBOOK_PAGE_ID
  const token = process.env.FACEBOOK_PAGE_TOKEN
  const campos = 'id,message,created_time,permalink_url,full_picture,'
    + 'comments.filter(stream).limit(100).summary(true){id,message,created_time,from{id,name},like_count,comment_count,parent{id}}'

  const publicaciones = []
  let siguiente = `${FB}${pagina}/posts?limit=50&fields=${encodeURIComponent(campos)}&access_token=${token}`
  for (let i = 0; i < FB_MAX_PAGINAS && siguiente; i++) {
    const r = await fb(siguiente)
    publicaciones.push(...r.data)
    siguiente = r.paging?.next
  }

  const filas = []
  for (const p of publicaciones) {
    // Si una publicación tiene más de 100 comentarios, se traen los demás
    const comentarios = [...(p.comments?.data || [])]
    let mas = p.comments?.paging?.next
    while (mas) {
      const r = await fb(mas)
      comentarios.push(...r.data)
      mas = r.paging?.next
    }
    for (const c of comentarios) {
      filas.push({
        id: `facebook:${c.id}`,
        red: 'facebook',
        publicacion_id: p.id,
        publicacion_titulo: tituloFb(p.message),
        publicacion_url: p.permalink_url || `https://www.facebook.com/${p.id}`,
        publicacion_imagen: p.full_picture || null,
        // Con la app en modo desarrollo Facebook puede ocultar el nombre
        autor: c.from?.name || 'Usuario de Facebook',
        texto: c.message || '',
        fecha: c.created_time,
        likes: c.like_count || 0,
        respuestas: c.comment_count || 0,
        es_respuesta: Boolean(c.parent),
        del_canal: c.from?.id === pagina,
        sincronizado_at: new Date().toISOString(),
      })
    }
  }
  const { followers_count: seguidores } = await fb(`${FB}${pagina}?fields=followers_count&access_token=${token}`)
  return { filas, publicaciones: publicaciones.length, seguidores }
}

// Hashtags que identifican a cada personaje en Facebook: su nombre o el nombre de su
// sección (sin espacios ni acentos). Igual que las claves de PERSONAJES en src/data.js.
const HASHTAGS_PERSONAJE = {
  narizio: ['narizio', 'nariziolfario', 'nariziolfarió'],
  lizzet: ['lizzet', 'lizzetarriaga'],
  rolando: ['elrolando', 'rolando', 'dandoelrol'],
  donaPelos: ['donapelos', 'lavozdelabanqueta'],
  chicharo: ['elchicharo', 'chicharo', 'loquenotecontaron'],
  pancracio: ['pancracio', 'pancraciomigajon', 'conlasmanosenlamasa'],
  laMari: ['lamari', 'sobrelamesa'],
  misteriozo: ['misteriozo', 'elojoquetodolove'],
  elPoli: ['elpoli', 'lacuentapendiente'],
  elVrayan: ['elvrayan', 'vrayan', 'checatesta'],
  yakazi: ['yakazi', 'yamerito'],
  veranito: ['veranito', 'veranita'],
  betoBarrigol: ['betobarrigol'],
  dulceVictoria: ['dulcevictoria'],
}
const normFb = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const DUENO_HASHTAG = new Map(Object.entries(HASHTAGS_PERSONAJE).flatMap(([k, tags]) => tags.map(t => [normFb(t), k])))
const palabrasFb = t => new Set(normFb(t).split(/[^a-z0-9ñ]+/).filter(w => w.length >= 4))

// De quién es una publicación: primero por hashtag; si no tiene, por parecido con el
// título de una nota del panel (que sí guarda su personaje)
const personajeDe = (mensaje, notas) => {
  for (const h of (mensaje || '').match(/#[\p{L}\p{N}_]+/gu) || []) {
    const k = DUENO_HASHTAG.get(normFb(h.slice(1)))
    if (k) return k
  }
  const p = palabrasFb(tituloFb(mensaje))
  if (p.size < 3) return null
  let mejor = null, puntos = 0
  for (const n of notas) {
    let comun = 0
    for (const w of n.palabras) if (p.has(w)) comun++
    const s = comun / Math.min(p.size, n.palabras.size || 1)
    if (s > puntos) { puntos = s; mejor = n.personaje }
  }
  return puntos >= 0.6 ? mejor : null
}

// Ranking de personajes en Facebook: suma comentarios, reacciones y compartidos
export async function personajesFacebook(db) {
  const pagina = process.env.FACEBOOK_PAGE_ID
  const token = process.env.FACEBOOK_PAGE_TOKEN
  const { data: notasDb, error } = await db.from('noticias').select('personaje, title')
  if (error) throw new Error(error.message)
  const notas = notasDb.map(n => ({ personaje: n.personaje, palabras: palabrasFb(n.title) }))

  const campos = 'message,comments.summary(true).limit(0),reactions.summary(true).limit(0),shares'
  const porPersonaje = new Map()
  let sinPersonaje = 0
  let siguiente = `${FB}${pagina}/posts?limit=100&fields=${encodeURIComponent(campos)}&access_token=${token}`
  for (let i = 0; i < 5 && siguiente; i++) {
    const r = await fb(siguiente)
    for (const p of r.data) {
      const clave = personajeDe(p.message, notas)
      if (!clave) { sinPersonaje++; continue }
      const x = porPersonaje.get(clave) || { personaje: clave, publicaciones: 0, comentarios: 0, reacciones: 0, compartidos: 0 }
      x.publicaciones++
      x.comentarios += p.comments?.summary?.total_count || 0
      x.reacciones += p.reactions?.summary?.total_count || 0
      x.compartidos += p.shares?.count || 0
      porPersonaje.set(clave, x)
    }
    siguiente = r.paging?.next
  }
  return { personajes: [...porPersonaje.values()].sort((a, b) => b.comentarios - a.comentarios), sinPersonaje }
}

// Guarda en lotes; si aún no existe la columna publicacion_imagen (14_comentarios_imagen.sql), la omite
async function guardar(db, filas) {
  let sinImagen = false
  for (let i = 0; i < filas.length; i += 500) {
    let lote = filas.slice(i, i + 500)
    if (sinImagen) lote = lote.map(({ publicacion_imagen, ...f }) => f)
    let { error } = await db.from('comentarios').upsert(lote)
    if (error && /publicacion_imagen/.test(error.message)) {
      sinImagen = true
      ;({ error } = await db.from('comentarios').upsert(lote.map(({ publicacion_imagen, ...f }) => f)))
    }
    if (error) throw new Error(/comentarios/.test(error.message) && /exist|find/.test(error.message)
      ? 'Falta ejecutar supabase/11_comentarios.sql' : error.message)
  }
}

export default async function handler(req, res) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !llave) return responder(res, 500, { mensaje: 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor.' })
  const db = createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false } })

  // Solo administradores
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  const { data: quien } = token ? await db.auth.getUser(token) : { data: null }
  if (!quien?.user) return responder(res, 401, { mensaje: 'Inicia sesión de nuevo.' })
  const { data: esAdmin } = await db.from('admins').select('user_id').eq('user_id', quien.user.id).maybeSingle()
  const { data: miembro } = esAdmin ? { data: null } : await db.from('equipo').select('modulos').eq('user_id', quien.user.id).maybeSingle()
  if (!esAdmin && !miembro?.modulos?.includes('comentarios')) return responder(res, 403, { mensaje: 'No tienes permiso para el módulo Comentarios.' })

  if (req.method !== 'POST') return responder(res, 405, { mensaje: 'Método no permitido.' })

  const body = await leerJson(req)
  if (body.accion === 'personajes' && body.red === 'facebook') {
    if (!process.env.FACEBOOK_PAGE_TOKEN) return responder(res, 500, { mensaje: 'Falta FACEBOOK_PAGE_TOKEN en el servidor.' })
    try { return responder(res, 200, await personajesFacebook(db)) }
    catch (e) { return responder(res, 500, { mensaje: e.message }) }
  }
  if (body.accion === 'personajes') {
    if (!process.env.YOUTUBE_API_KEY) return responder(res, 500, { mensaje: 'Falta YOUTUBE_API_KEY en el servidor.' })
    try { return responder(res, 200, { personajes: await personajesYoutube(db) }) }
    catch (e) { return responder(res, 500, { mensaje: e.message }) }
  }

  const resultado = { redes: {}, errores: [] }
  if (process.env.YOUTUBE_API_KEY) {
    try {
      const { filas, estadisticas } = await comentariosYoutube()
      await guardar(db, filas)
      resultado.redes.youtube = { comentarios: filas.length, suscriptores: Number(estadisticas.subscriberCount), vistas: Number(estadisticas.viewCount), videos: Number(estadisticas.videoCount) }
    } catch (e) {
      resultado.errores.push(e.message)
    }
  } else {
    resultado.errores.push('YouTube: falta YOUTUBE_API_KEY en el servidor')
  }

  if (process.env.FACEBOOK_PAGE_TOKEN && process.env.FACEBOOK_PAGE_ID) {
    try {
      const { filas, publicaciones, seguidores } = await comentariosFacebook()
      await guardar(db, filas)
      resultado.redes.facebook = { comentarios: filas.length, publicaciones, seguidores }
    } catch (e) {
      resultado.errores.push(e.message)
    }
  } else {
    resultado.errores.push('Facebook: falta FACEBOOK_PAGE_TOKEN o FACEBOOK_PAGE_ID en el servidor')
  }
  return responder(res, resultado.errores.length && !Object.keys(resultado.redes).length ? 500 : 200, resultado)
}
