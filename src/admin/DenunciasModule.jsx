import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Btn, Icon, Tabs } from '../components/ui'
import { RankBars } from '../components/Charts'

const ESTADOS = [
  { id: 'nueva', label: 'Nueva' },
  { id: 'revisada', label: 'Revisada' },
  { id: 'expediente', label: 'Se abrió expediente' },
  { id: 'descartada', label: 'Descartada' },
]
const CLASE_ESTADO = { nueva: 'pendiente', revisada: 'hoy', expediente: 'publicada', descartada: 'atrasada' }

const PERIODOS = [
  { id: '1', label: 'Hoy' },
  { id: '7', label: '7 días' },
  { id: '30', label: '30 días' },
  { id: 'todo', label: 'Todo' },
]

const fmt = iso => new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const inicioDeHoy = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() }
const conteo = (lista, k) => {
  const m = new Map()
  for (const d of lista) m.set(d[k], (m.get(d[k]) || 0) + 1)
  return [...m.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n)
}

function DenunciaRow({ d, onCambio, onBorrar }) {
  const [busy, setBusy] = useState(false)
  const cambiar = async estado => {
    setBusy(true)
    await onCambio(d.id, estado)
    setBusy(false)
  }
  return (
    <article className="den-row">
      <div className="den-row-head">
        <p className="mon-meta">
          <strong>{d.municipio}</strong> · {d.tipo} · {fmt(d.created_at)}
          <span className={`state state--${CLASE_ESTADO[d.estado]}`}>{ESTADOS.find(e => e.id === d.estado)?.label}</span>
        </p>
        <select value={d.estado} disabled={busy} onChange={e => cambiar(e.target.value)} aria-label="Estado de la denuncia">
          {ESTADOS.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
        </select>
      </div>
      <p className="com-texto">{d.descripcion}</p>
      <p className="mon-meta">
        {d.anonimo ? 'Anónima' : <>Contacto: <strong>{d.contacto || 'sin datos'}</strong></>}
        {d.ubicacion && <> · <a href={`https://maps.google.com/?q=${encodeURIComponent(d.ubicacion)}`} target="_blank" rel="noopener noreferrer">Ver ubicación</a></>}
      </p>
      <div className="nrow-actions">
        {d.archivos.map((url, i) => (
          <Btn key={url} as="a" variant="ghost" size="sm" icon={/\.pdf$/i.test(url) ? 'doc' : 'camera'} href={url} target="_blank" rel="noopener noreferrer">
            {/\.pdf$/i.test(url) ? 'PDF' : 'Foto'} {i + 1}
          </Btn>
        ))}
        <Btn variant="ghost" size="sm" icon="close" onClick={() => onBorrar(d)}>Borrar</Btn>
      </div>
    </article>
  )
}

export default function DenunciasModule() {
  const [todas, setTodas] = useState(null)
  const [error, setError] = useState('')
  const [periodo, setPeriodo] = useState('30')
  const [estado, setEstado] = useState('todas')

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('denuncias').select('*').order('created_at', { ascending: false }).limit(5000)
    if (error) {
      setError(/denuncias/.test(error.message) ? 'Falta ejecutar supabase/13_denuncias.sql en Supabase.' : error.message)
      setTodas([])
    } else {
      setError('')
      setTodas(data)
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  const enPeriodo = useMemo(() => {
    if (!todas) return []
    const desde = periodo === 'todo' ? 0 : periodo === '1' ? inicioDeHoy() : Date.now() - Number(periodo) * 864e5
    return todas.filter(d => new Date(d.created_at).getTime() >= desde)
  }, [todas, periodo])

  const lista = estado === 'todas' ? enPeriodo : enPeriodo.filter(d => d.estado === estado)

  const cambiarEstado = async (id, nuevo) => {
    const { error } = await supabase.from('denuncias').update({ estado: nuevo }).eq('id', id)
    if (error) return setError('No se pudo cambiar el estado. Intenta de nuevo.')
    setTodas(t => t.map(d => d.id === id ? { ...d, estado: nuevo } : d))
  }

  const borrar = async d => {
    if (!window.confirm(`¿Borrar la denuncia de ${d.municipio} del ${fmt(d.created_at)}? No se puede deshacer.`)) return
    const { error } = await supabase.from('denuncias').delete().eq('id', d.id)
    if (error) return setError('No se pudo borrar. Intenta de nuevo.')
    setTodas(t => t.filter(x => x.id !== d.id))
  }

  const hoy = (todas || []).filter(d => new Date(d.created_at).getTime() >= inicioDeHoy()).length
  const nuevas = (todas || []).filter(d => d.estado === 'nueva').length

  return (
    <div className="adm-page">
      <header className="adm-head">
        <div>
          <p className="adm-kicker">Módulo</p>
          <h1 className="adm-h1">Denuncias ciudadanas</h1>
          <p className="adm-stats com-sub">Las que se envían desde el formulario de denuncia del sitio.</p>
        </div>
        <div className="mon-head-actions">
          <Btn variant="primary" icon="search" onClick={cargar}>Actualizar</Btn>
        </div>
      </header>

      {error && <p className="adm-error">{error}</p>}

      <div className="cal-stats com-stats">
        <div className="cal-stat"><strong>{todas?.length ?? '–'}</strong> en total</div>
        <div className="cal-stat cal-stat--hoy"><strong>{todas ? hoy : '–'}</strong> hoy</div>
        <div className="cal-stat"><strong>{enPeriodo.length}</strong> en el periodo</div>
        <div className="cal-stat cal-stat--atrasada"><strong>{todas ? nuevas : '–'}</strong> sin revisar</div>
      </div>

      <section className="adm-panel mon-filtros">
        <div className="mon-tabs">
          <Tabs id="denper" small items={PERIODOS} value={periodo} onChange={setPeriodo} />
          <Tabs id="denest" small items={[{ id: 'todas', label: 'Todas' }, ...ESTADOS.map(e => ({ id: e.id, label: e.label }))]} value={estado} onChange={setEstado} />
        </div>
      </section>

      {enPeriodo.length > 0 && (
        <div className="com-grid">
          <section className="adm-panel">
            <h2 className="adm-h2"><Icon name="pin" size={18} /> Por municipio</h2>
            <RankBars rows={conteo(enPeriodo, 'municipio').slice(0, 10)} valueKey="n" />
          </section>
          <section className="adm-panel">
            <h2 className="adm-h2"><Icon name="alert" size={18} /> Por tipo de problema</h2>
            <RankBars rows={conteo(enPeriodo, 'tipo')} valueKey="n" />
          </section>
        </div>
      )}

      <section className="adm-panel">
        {todas === null ? <p className="adm-muted">Cargando denuncias…</p> : lista.length === 0 ? (
          <p className="adm-muted">No hay denuncias con estos filtros.</p>
        ) : (
          <>
            <p className="mon-pie">{lista.length} denuncias</p>
            <div className="nlist">
              {lista.map(d => <DenunciaRow key={d.id} d={d} onCambio={cambiarEstado} onBorrar={borrar} />)}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
