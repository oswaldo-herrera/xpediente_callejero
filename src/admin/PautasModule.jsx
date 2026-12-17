import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Btn, Icon, Tabs } from '../components/ui'
import { RankBars } from '../components/Charts'

const REDES = { facebook: 'Facebook', youtube: 'YouTube' }
const FILTROS = [{ id: 'todas', label: 'Todas' }, { id: 'facebook', label: 'Facebook' }, { id: 'youtube', label: 'YouTube' }]
const REACCIONES = { reaction_like: 'Me gusta', reaction_love: 'Me encanta', reaction_haha: 'Me divierte', reaction_wow: 'Me asombra', reaction_sorry: 'Me entristece', reaction_anger: 'Me enoja', reaction_care: 'Me importa' }
const ACTUALIZAR_CADA = 5 * 60 * 1000

const num = n => n == null ? '—' : Math.round(n).toLocaleString('es-MX')
const fmt = iso => iso ? new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
const fmtHora = iso => new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const segundos = s => s == null ? '—' : s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`

const api = async body => {
  const { data } = await supabase.auth.getSession()
  const r = await fetch('/api/pautas', {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.session?.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(json.mensaje || 'No se pudo consultar.')
  return json
}

const RedTag = ({ red }) => <span className={`pau-red pau-red--${red}`}>{REDES[red] || red}</span>

// Cifras, retención, crecimiento y comentarios de una pauta
function DetallePauta({ pauta, onBorrar }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [cargando, setCargando] = useState(false)
  const [hora, setHora] = useState(null)

  const cargar = useCallback(() => {
    setCargando(true)
    api({ accion: 'datos', id: pauta.id })
      .then(r => { setD(r); setError(''); setHora(new Date().toISOString()) })
      .catch(e => setError(e.message))
      .finally(() => setCargando(false))
  }, [pauta.id])

  useEffect(() => {
    setD(null)
    cargar()
    const t = setInterval(cargar, ACTUALIZAR_CADA)
    return () => clearInterval(t)
  }, [cargar])

  const borrar = async () => {
    if (!confirm('¿Quitar esta pauta del seguimiento? (No se borra nada en la red social)')) return
    try { await api({ accion: 'borrar', id: pauta.id }); onBorrar(pauta.id) } catch (e) { setError(e.message) }
  }

  const c = d?.cifras
  const reacciones = Object.entries(d?.reacciones || {}).filter(([, n]) => n > 0)
    .map(([k, n]) => ({ name: REACCIONES[k] || k.replace('reaction_', ''), n })).sort((a, b) => b.n - a.n)
  const historial = (d?.historial || []).filter(h => h.reproducciones != null)
  const maxHist = Math.max(1, ...historial.map(h => h.reproducciones))
  const enAnuncio = c && d.red === 'facebook' && c.comentarios > d.comentariosVisibles ? c.comentarios - d.comentariosVisibles : 0

  return (
    <>
      <section className="adm-panel pau-cab">
        {pauta.imagen ? <img className="pau-cab-img" src={d?.info?.imagen || pauta.imagen} alt="" /> : <span className="pau-cab-img" />}
        <div className="pau-cab-txt">
          <p className="mon-meta"><RedTag red={pauta.red} /> Publicada el {fmt(d?.info?.publicado || pauta.publicado)}</p>
          <h2 className="adm-h2 pau-titulo">{d?.info?.titulo || pauta.titulo}</h2>
          <p className="mon-meta">{hora ? <>Datos al {fmt(hora)} · se actualiza sola cada 5 minutos</> : 'Consultando…'}</p>
          <div className="pau-acciones com-no-print">
            <Btn as="a" variant="ghost" size="sm" icon="ext" href={pauta.url} target="_blank" rel="noopener noreferrer">Ver en {REDES[pauta.red]}</Btn>
            <Btn variant="ghost" size="sm" icon="search" onClick={cargar} disabled={cargando}>{cargando ? 'Actualizando…' : 'Actualizar'}</Btn>
            <Btn variant="ghost" size="sm" icon="share" onClick={() => window.print()}>PDF</Btn>
            <Btn variant="ghost" size="sm" icon="close" onClick={borrar}>Quitar</Btn>
          </div>
        </div>
      </section>

      {error && <p className="adm-error">{error}</p>}
      {!d && !error && <p className="adm-muted">Consultando {REDES[pauta.red]}…</p>}

      {d && (
        <>
          <div className="cal-stats pau-stats">
            {c.reproducciones != null && <div className="cal-stat"><strong>{num(c.reproducciones)}</strong> reproducciones</div>}
            {c.promedio != null && <div className="cal-stat"><strong>{segundos(c.promedio)}</strong> tiempo promedio visto</div>}
            <div className="cal-stat"><strong>{num(c.reacciones)}</strong> {pauta.red === 'youtube' ? 'me gusta' : 'reacciones'}</div>
            <div className="cal-stat"><strong>{num(c.comentarios)}</strong> comentarios</div>
            {c.compartidos != null && <div className="cal-stat"><strong>{num(c.compartidos)}</strong> compartidos</div>}
            {c.repeticiones != null && <div className="cal-stat"><strong>{num(c.repeticiones)}</strong> repeticiones</div>}
          </div>

          <div className="com-grid">
            {d.retencion.length > 0 && (
              <section className="adm-panel com-full">
                <h2 className="adm-h2"><Icon name="chart" size={18} /> Retención del público</h2>
                <p className="adm-stats">Porcentaje de personas que sigue viendo en cada segundo del video.</p>
                <div className="com-dias" role="img" aria-label="Retención del público">
                  {d.retencion.map(r => (
                    <div key={r.s} className="com-dia" title={`Segundo ${r.s}: ${Math.round(r.v * 100)} %`}>
                      <span className="com-dia-barra" style={{ height: `${r.v * 100}%` }} />
                    </div>
                  ))}
                </div>
                <p className="com-dias-eje"><span>Inicio</span><span>Final del video</span></p>
              </section>
            )}

            {historial.length > 1 && (
              <section className="adm-panel com-full">
                <h2 className="adm-h2"><Icon name="clock" size={18} /> Cómo van creciendo las reproducciones</h2>
                <div className="com-dias" role="img" aria-label="Reproducciones en el tiempo">
                  {historial.map(h => (
                    <div key={h.t} className="com-dia" title={`${fmtHora(h.t)}: ${num(h.reproducciones)} reproducciones`}>
                      <span className="com-dia-barra" style={{ height: `${(h.reproducciones / maxHist) * 100}%` }} />
                    </div>
                  ))}
                </div>
                <p className="com-dias-eje"><span>{fmtHora(historial[0].t)}</span><span>{fmtHora(historial.at(-1).t)}</span></p>
              </section>
            )}

            {reacciones.length > 0 && (
              <section className="adm-panel">
                <h2 className="adm-h2"><Icon name="users" size={18} /> Reacciones</h2>
                <RankBars rows={reacciones} valueKey="n" />
              </section>
            )}

            <section className={`adm-panel${reacciones.length ? '' : ' com-full'}`}>
              <h2 className="adm-h2"><Icon name="quote" size={18} /> Comentarios ({d.comentarios.length})</h2>
              {pauta.red === 'facebook' && <p className="adm-stats">Solo de Facebook. Si la publicación también salió en Instagram, esos comentarios aún no se incluyen.</p>}
              {enAnuncio > 0 && (
                <p className="adm-p com-aviso">
                  {enAnuncio} {enAnuncio === 1 ? 'comentario se hizo' : 'comentarios se hicieron'} sobre el anuncio. Facebook los guarda en el
                  Administrador de anuncios; aparecerán aquí cuando conectemos la cuenta publicitaria.
                </p>
              )}
              {!d.comentarios.length ? <p className="adm-muted">Todavía no hay comentarios visibles.</p> : (
                <ul className="com-dest pau-coms">
                  {d.comentarios.map(cm => (
                    <li key={cm.id} className={cm.es_respuesta ? 'pau-resp' : ''}>
                      <p className="mon-meta"><strong>{cm.autor}</strong> · {fmt(cm.fecha)}{cm.es_respuesta && <span className="com-tag">respuesta</span>}</p>
                      <p className="com-texto">{cm.texto}</p>
                      <p className="mon-meta">{cm.likes} me gusta{!cm.es_respuesta && <> · {cm.respuestas} respuestas</>}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </>
  )
}

export default function PautasModule() {
  const [pautas, setPautas] = useState(null)
  const [error, setError] = useState('')
  const [sel, setSel] = useState(null)
  const [filtro, setFiltro] = useState('todas')
  const [link, setLink] = useState('')
  const [agregando, setAgregando] = useState(false)
  const [recientes, setRecientes] = useState(null)
  const [verRecientes, setVerRecientes] = useState(false)

  useEffect(() => {
    api({ accion: 'lista' })
      .then(r => { setPautas(r.pautas); setSel(s => s || r.pautas[0]?.id || null) })
      .catch(e => { setError(e.message); setPautas([]) })
  }, [])

  const abrirRecientes = () => {
    setVerRecientes(v => !v)
    if (!recientes) api({ accion: 'recientes' }).then(r => setRecientes(r.recientes)).catch(e => setError(e.message))
  }

  const agregar = async datos => {
    setAgregando(true); setError('')
    try {
      const { pauta } = await api({ accion: 'agregar', ...datos })
      setPautas(l => [pauta, ...(l || []).filter(p => p.id !== pauta.id)])
      setSel(pauta.id); setLink(''); setVerRecientes(false)
    } catch (e) { setError(e.message) }
    setAgregando(false)
  }

  const visibles = (pautas || []).filter(p => filtro === 'todas' || p.red === filtro)
  const actual = pautas?.find(p => p.id === sel)
  const yaEsta = r => pautas?.some(p => p.red === r.red && p.pub_id === r.pub_id)

  return (
    <div className="adm-page com-page pau-page">
      <header className="adm-head">
        <div>
          <p className="adm-kicker">Módulo</p>
          <h1 className="adm-h1">Pautas</h1>
          <p className="adm-stats com-sub">Seguimiento en vivo de las publicaciones que se están promocionando en Facebook y YouTube.</p>
        </div>
      </header>

      <section className="adm-panel com-no-print">
        <form className="pau-form" onSubmit={e => { e.preventDefault(); if (link.trim()) agregar({ url: link.trim() }) }}>
          <label className="field">
            <span>Link de la publicación (Facebook o YouTube)</span>
            <input type="url" value={link} onChange={e => setLink(e.target.value)} placeholder="https://www.facebook.com/reel/… o https://youtu.be/…" />
          </label>
          <Btn type="submit" icon="check" disabled={agregando || !link.trim()}>{agregando ? 'Agregando…' : 'Agregar pauta'}</Btn>
          <Btn type="button" variant="ghost" icon="play" onClick={abrirRecientes}>{verRecientes ? 'Ocultar recientes' : 'Elegir de mis videos'}</Btn>
        </form>
        {verRecientes && (
          !recientes ? <p className="adm-muted">Buscando tus videos recientes…</p> : (
            <div className="pau-recientes">
              {recientes.map(r => (
                <button key={`${r.red}:${r.pub_id}`} className="pau-rec" disabled={agregando || yaEsta(r)} onClick={() => agregar({ red: r.red, pub_id: r.pub_id })}>
                  {r.imagen ? <img src={r.imagen} alt="" loading="lazy" /> : <span className="pau-rec-img" />}
                  <span className="pau-rec-txt">
                    <RedTag red={r.red} />
                    <strong>{r.titulo}</strong>
                    <em>{yaEsta(r) ? 'Ya está en pautas' : fmt(r.publicado)}</em>
                  </span>
                </button>
              ))}
            </div>
          )
        )}
      </section>

      {error && <p className="adm-error">{error}</p>}

      {pautas === null ? <p className="adm-muted">Cargando pautas…</p> : !pautas.length ? (
        <section className="adm-panel"><p className="adm-p">Aún no hay pautas. Pega el link de la publicación que estás promocionando o elígela de tus videos.</p></section>
      ) : (
        <>
          <section className="adm-panel com-no-print">
            <div className="mon-tabs"><Tabs id="paufiltro" small items={FILTROS} value={filtro} onChange={setFiltro} /></div>
            <div className="pau-lista">
              {visibles.map(p => (
                <button key={p.id} className={`pau-item${p.id === sel ? ' pau-item--on' : ''}`} onClick={() => setSel(p.id)}>
                  {p.imagen ? <img src={p.imagen} alt="" loading="lazy" /> : <span className="pau-rec-img" />}
                  <span className="pau-rec-txt"><RedTag red={p.red} /><strong>{p.titulo}</strong></span>
                </button>
              ))}
              {!visibles.length && <p className="adm-muted">No hay pautas de {REDES[filtro]}.</p>}
            </div>
          </section>
          {actual && <DetallePauta key={actual.id} pauta={actual} onBorrar={id => { setPautas(l => l.filter(p => p.id !== id)); setSel(null) }} />}
        </>
      )}
    </div>
  )
}
