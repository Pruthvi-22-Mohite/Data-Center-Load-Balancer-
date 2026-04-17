import { useState, useEffect, useRef, useCallback } from 'react'
import {
  AreaChart, Area, LineChart, Line,
  BarChart, Bar, RadarChart, Radar, PolarGrid, PolarAngleAxis,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, Cell
} from 'recharts'

// ── Constants ──────────────────────────────────────────────────────────────────
const WS_URL       = 'ws://localhost:8000/ws/dashboard'
const API_URL      = 'http://localhost:8000'
const MAX_HISTORY  = 60
const NODE_COLORS  = { 'Node-8001': '#4dabf7', 'Node-8002': '#845ef7', 'Node-8003': '#38d9a9' }
const NODE_IDS     = ['Node-8001', 'Node-8002', 'Node-8003']

// Exponential backoff constants
const WS_BACKOFF_BASE = 1000   // ms — first retry delay
const WS_BACKOFF_MAX  = 30000  // ms — ceiling (30 s)

// ── useWsConnection — robust WebSocket hook with exponential backoff ───────────
function useWsConnection({ onMessage }) {
  const [connected, setConnected]     = useState(false)
  const [retryCount, setRetryCount]   = useState(0)
  const [errorMsg, setErrorMsg]       = useState('')

  const wsRef      = useRef(null)
  const retryRef   = useRef(0)          // mirrors retryCount without closure staleness
  const timerRef   = useRef(null)       // pending setTimeout handle
  const unmounted  = useRef(false)

  const connect = useCallback(() => {
    // Clean up any existing socket before opening a new one
    if (wsRef.current) {
      wsRef.current.onclose = null      // prevent recursive retry from old socket
      wsRef.current.close()
    }

    const ws = new WebSocket(WS_URL)
    wsRef.current = ws

    ws.onopen = () => {
      if (unmounted.current) return
      retryRef.current = 0
      setRetryCount(0)
      setConnected(true)
      setErrorMsg('')
    }

    ws.onmessage = (evt) => {
      if (unmounted.current) return
      try { onMessage(JSON.parse(evt.data)) } catch (_) { /* ignore bad frames */ }
    }

    ws.onerror = () => {
      if (unmounted.current) return
      setErrorMsg('WebSocket error — ensure the load balancer is running on :8000')
    }

    ws.onclose = () => {
      if (unmounted.current) return
      setConnected(false)

      // Exponential backoff: 1 s, 2 s, 4 s, 8 s … capped at 30 s
      const delay = Math.min(WS_BACKOFF_BASE * 2 ** retryRef.current, WS_BACKOFF_MAX)
      retryRef.current += 1
      setRetryCount(retryRef.current)
      setErrorMsg(`Reconnecting in ${(delay / 1000).toFixed(0)}s… (attempt ${retryRef.current})`)

      timerRef.current = setTimeout(() => {
        if (!unmounted.current) connect()
      }, delay)
    }
  }, [onMessage])

  useEffect(() => {
    unmounted.current = false
    connect()
    return () => {
      unmounted.current = true
      clearTimeout(timerRef.current)
      if (wsRef.current) {
        wsRef.current.onclose = null   // prevent retry loop after unmount
        wsRef.current.close()
      }
    }
  }, [connect])

  return { connected, retryCount, errorMsg }
}

// ── Helpers ────────────────────────────────────────────────────────────────────
const fmt = (n, d = 0) => (typeof n === 'number' ? n.toFixed(d) : '–')

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  return (
    <div style={{
      background: '#1c2845', border: '1px solid #243058',
      borderRadius: 10, padding: '10px 14px', fontSize: 12
    }}>
      <p style={{ color: '#8892b0', marginBottom: 6 }}>{label}</p>
      {payload.map((p, i) => (
        <p key={i} style={{ color: p.color, fontFamily: 'JetBrains Mono, monospace' }}>
          {p.name}: <strong>{fmt(p.value, 1)}</strong>
        </p>
      ))}
    </div>
  )
}

// ── NodeCard ───────────────────────────────────────────────────────────────────
function NodeCard({ node }) {
  const color    = NODE_COLORS[node.node_id] || '#4dabf7'
  const status   = node.status || 'unknown'
  const cpu      = node.cpu_usage || 0
  const conns    = node.active_connections || 0
  const maxConns = 50    // visual scale ceiling
  const connPct  = Math.min((conns / maxConns) * 100, 100)

  const cpuClass = cpu > 70 ? 'cpu-high' : cpu > 40 ? 'cpu-medium' : ''

  return (
    <div className={`node-card ${status}`} style={{ '--node-color': color }}>
      <div className="node-header">
        <span className="node-id">{node.node_id}</span>
        <span className={`node-status ${status}`}>{status}</span>
      </div>

      <div className="node-metrics">
        {/* CPU */}
        <div className="metric-row">
          <div className="metric-label">
            <span className="metric-name">CPU Usage</span>
            <span className="metric-value">{fmt(cpu, 1)}%</span>
          </div>
          <div className="progress-bar">
            <div className={`progress-fill ${cpuClass}`} style={{ width: `${cpu}%`, background: cpuClass ? undefined : color }} />
          </div>
        </div>

        {/* Active Connections */}
        <div className="metric-row">
          <div className="metric-label">
            <span className="metric-name">Active Connections</span>
            <span className="metric-value">{conns}</span>
          </div>
          <div className="progress-bar">
            <div className="progress-fill" style={{ width: `${connPct}%`, background: color }} />
          </div>
        </div>

        {/* Port */}
        <div className="node-total">
          <span className="node-total-label">Port</span>
          <span className="node-total-value" style={{ fontFamily: 'JetBrains Mono, monospace' }}>
            :{node.port}
          </span>
        </div>

        {/* Total Requests */}
        <div className="node-total" style={{ borderTop: 'none', marginTop: 0, paddingTop: 0 }}>
          <span className="node-total-label">Total Served</span>
          <span className="node-total-value">{(node.total_requests_served || 0).toLocaleString()}</span>
        </div>
      </div>
    </div>
  )
}

// ── Main App ───────────────────────────────────────────────────────────────────
export default function App() {
  const [algorithm, setAlgorithm]     = useState('round_robin')
  const [snapshot, setSnapshot]       = useState(null)
  const [reqHistory, setReqHistory]   = useState([])
  const [connHistory, setConnHistory] = useState([])
  const [cpuHistory, setCpuHistory]   = useState([])
  const [algoError, setAlgoError]     = useState('')

  const tickRef = useRef(0)

  // ── Message handler (stable ref — passed to useWsConnection) ────────────────
  const handleMessage = useCallback((data) => {
    setSnapshot(data)
    setAlgorithm(data.algorithm)

    const label = `${++tickRef.current}s`

    setReqHistory(prev => [...prev, { time: label, rps: data.requests_per_second }].slice(-MAX_HISTORY))

    const connPoint = { time: label }
    const cpuPoint  = { time: label }
    ;(data.nodes || []).forEach(n => {
      connPoint[n.node_id] = n.active_connections || 0
      cpuPoint[n.node_id]  = n.cpu_usage || 0
    })
    setConnHistory(prev => [...prev, connPoint].slice(-MAX_HISTORY))
    setCpuHistory( prev => [...prev, cpuPoint ].slice(-MAX_HISTORY))
  }, [])

  // ── WebSocket with exponential backoff reconnection ─────────────────────────
  const { connected, retryCount, errorMsg: wsError } = useWsConnection({ onMessage: handleMessage })

  // ── Algorithm Switch ─────────────────────────────────────────────────────────
  const switchAlgorithm = async (algo) => {
    setAlgoError('')
    try {
      const res = await fetch(`${API_URL}/algorithm/${algo}`, { method: 'POST' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setAlgorithm(algo)
    } catch (e) {
      setAlgoError(`Switch failed: ${e.message} — is the load balancer running?`)
    }
  }

  // ── Derived metrics ──────────────────────────────────────────────────────────
  const nodes        = snapshot?.nodes || []
  const totalReqs    = snapshot?.total_requests || 0
  const totalErrors  = snapshot?.total_errors || 0
  const rps          = snapshot?.requests_per_second || 0
  const healthyNodes = nodes.filter(n => n.status === 'healthy').length

  // Radar data
  const radarData = nodes.map(n => ({
    node: n.node_id?.replace('Node-', 'N-') ?? '?',
    cpu: n.cpu_usage || 0,
    connections: Math.min(n.active_connections || 0, 50),
    fullNode: n.node_id,
  }))

  return (
    <div className="app-shell">
      {/* ── Header ── */}
      <header className="header">
        <div className="header-brand">
          <div className="header-icon">⚖️</div>
          <div>
            <div className="header-title">Traffic Load Balancer</div>
            <div className="header-subtitle">Data Center Simulation · Real-time Dashboard</div>
          </div>
        </div>

        <div className="header-controls">
          {(wsError || algoError) && (
            <span style={{ color: '#ff6b6b', fontSize: 11, maxWidth: 340 }}>
              {wsError || algoError}
            </span>
          )}
          <div className={`ws-badge ${connected ? 'connected' : 'disconnected'}`}>
            <div className="ws-dot" />
            {connected
              ? 'WS LIVE'
              : retryCount > 0 ? `RETRY #${retryCount}` : 'CONNECTING…'
            }
          </div>
        </div>
      </header>

      <main className="main">

        {/* ── Algorithm Toggle ── */}
        <section className="algo-section">
          <span className="algo-label">Algorithm</span>
          <div className="algo-toggle">
            <button
              id="btn-round-robin"
              className={`algo-btn ${algorithm === 'round_robin' ? 'active' : ''}`}
              onClick={() => switchAlgorithm('round_robin')}
            >
              🔄 Round Robin
            </button>
            <button
              id="btn-least-conn"
              className={`algo-btn ${algorithm === 'least_connections' ? 'active' : ''}`}
              onClick={() => switchAlgorithm('least_connections')}
            >
              📊 Least Connections
            </button>
          </div>
          <span className="algo-active-label">
            Active: {algorithm === 'round_robin' ? 'Round Robin' : 'Least Connections'}
          </span>
        </section>

        {/* ── Stats Row ── */}
        <section className="stats-row">
          <div className="stat-card" style={{ '--card-accent': 'linear-gradient(90deg, #4dabf7, #845ef7)' }}>
            <div className="stat-icon">⚡</div>
            <div className="stat-label">Requests / sec</div>
            <div className="stat-value">
              {rps}<span className="stat-unit"> req/s</span>
            </div>
          </div>

          <div className="stat-card" style={{ '--card-accent': 'linear-gradient(90deg, #38d9a9, #4dabf7)' }}>
            <div className="stat-icon">📦</div>
            <div className="stat-label">Total Requests</div>
            <div className="stat-value">{totalReqs.toLocaleString()}</div>
          </div>

          <div className="stat-card" style={{ '--card-accent': 'linear-gradient(90deg, #845ef7, #f783ac)' }}>
            <div className="stat-icon">🟢</div>
            <div className="stat-label">Healthy Nodes</div>
            <div className="stat-value">
              {healthyNodes}<span className="stat-unit"> / {nodes.length}</span>
            </div>
          </div>

          <div className="stat-card" style={{ '--card-accent': 'linear-gradient(90deg, #ff6b6b, #ffa94d)' }}>
            <div className="stat-icon">❌</div>
            <div className="stat-label">Total Errors</div>
            <div className="stat-value" style={{ color: totalErrors > 0 ? '#ff6b6b' : undefined }}>
              {totalErrors.toLocaleString()}
            </div>
          </div>
        </section>

        {/* ── Node Cards ── */}
        <section>
          <div style={{ marginBottom: 12, fontSize: 13, fontWeight: 700, color: '#8892b0', textTransform: 'uppercase', letterSpacing: 1 }}>
            🖥️ Backend Nodes
          </div>
          <div className="nodes-grid">
            {nodes.length > 0
              ? nodes.map(n => <NodeCard key={n.node_id} node={n} />)
              : NODE_IDS.map(id => (
                  <NodeCard key={id} node={{ node_id: id, port: parseInt(id.split('-')[1]), status: 'unknown', active_connections: 0, cpu_usage: 0, total_requests_served: 0 }} />
                ))
            }
          </div>
        </section>

        {/* ── Charts ── */}
        <section className="chart-grid">

          {/* Requests / sec over time */}
          <div className="chart-card full-width">
            <div className="chart-header">
              <div>
                <div className="chart-title"><span className="icon">📈</span> Requests Per Second</div>
                <div className="chart-subtitle">Rolling 60-second window — live updates every 500ms</div>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={180}>
              <AreaChart data={reqHistory} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="rpsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="#4dabf7" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#4dabf7" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#243058" />
                <XAxis dataKey="time" tick={{ fill: '#4a5580', fontSize: 10 }} interval={9} />
                <YAxis tick={{ fill: '#4a5580', fontSize: 10 }} width={30} />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="rps" stroke="#4dabf7" fill="url(#rpsGrad)" strokeWidth={2} dot={false} name="req/s" />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Active Connections per node */}
          <div className="chart-card">
            <div className="chart-header">
              <div>
                <div className="chart-title"><span className="icon">🔗</span> Active Connections per Node</div>
                <div className="chart-subtitle">Live — reflects algorithm routing decisions</div>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={connHistory} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#243058" />
                <XAxis dataKey="time" tick={{ fill: '#4a5580', fontSize: 10 }} interval={9} />
                <YAxis tick={{ fill: '#4a5580', fontSize: 10 }} width={30} />
                <Tooltip content={<CustomTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11, color: '#8892b0' }} />
                {NODE_IDS.map(id => (
                  <Line
                    key={id} type="monotone" dataKey={id}
                    stroke={NODE_COLORS[id]} strokeWidth={2}
                    dot={false} name={id}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* CPU Usage per node */}
          <div className="chart-card">
            <div className="chart-header">
              <div>
                <div className="chart-title"><span className="icon">🧠</span> CPU Usage per Node</div>
                <div className="chart-subtitle">Simulated based on active connection load</div>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={cpuHistory} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
                <defs>
                  {NODE_IDS.map((id, i) => (
                    <linearGradient key={id} id={`cpuGrad${i}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor={NODE_COLORS[id]} stopOpacity={0.25} />
                      <stop offset="95%" stopColor={NODE_COLORS[id]} stopOpacity={0.0}  />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#243058" />
                <XAxis dataKey="time" tick={{ fill: '#4a5580', fontSize: 10 }} interval={9} />
                <YAxis domain={[0, 100]} tick={{ fill: '#4a5580', fontSize: 10 }} width={30} unit="%" />
                <Tooltip content={<CustomTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11, color: '#8892b0' }} />
                {NODE_IDS.map((id, i) => (
                  <Area
                    key={id} type="monotone" dataKey={id}
                    stroke={NODE_COLORS[id]} fill={`url(#cpuGrad${i})`}
                    strokeWidth={2} dot={false} name={id}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Snapshot bar chart */}
          <div className="chart-card">
            <div className="chart-header">
              <div>
                <div className="chart-title"><span className="icon">📊</span> Current Load Snapshot</div>
                <div className="chart-subtitle">Instantaneous active connections &amp; CPU</div>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart
                data={nodes.map(n => ({
                  node: n.node_id?.replace('Node-', 'N-') ?? '?',
                  connections: n.active_connections || 0,
                  cpu: n.cpu_usage || 0,
                  fullId: n.node_id,
                }))}
                margin={{ top: 5, right: 10, bottom: 0, left: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#243058" />
                <XAxis dataKey="node" tick={{ fill: '#8892b0', fontSize: 11 }} />
                <YAxis tick={{ fill: '#4a5580', fontSize: 10 }} width={30} />
                <Tooltip content={<CustomTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11, color: '#8892b0' }} />
                <Bar dataKey="connections" name="Active Conn." radius={[4,4,0,0]}>
                  {nodes.map(n => (
                    <Cell key={n.node_id} fill={NODE_COLORS[n.node_id] || '#4dabf7'} />
                  ))}
                </Bar>
                <Bar dataKey="cpu" name="CPU %" fill="#845ef7" radius={[4,4,0,0]} opacity={0.5} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Radar chart */}
          <div className="chart-card">
            <div className="chart-header">
              <div>
                <div className="chart-title"><span className="icon">🕸️</span> Node Load Radar</div>
                <div className="chart-subtitle">CPU vs connections balance across nodes</div>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <RadarChart data={radarData} cx="50%" cy="50%" outerRadius={70}>
                <PolarGrid stroke="#243058" />
                <PolarAngleAxis dataKey="node" tick={{ fill: '#8892b0', fontSize: 11 }} />
                <Radar name="CPU %"  dataKey="cpu"   stroke="#4dabf7" fill="#4dabf7" fillOpacity={0.15} />
                <Radar name="Conns"  dataKey="connections" stroke="#845ef7" fill="#845ef7" fillOpacity={0.15} />
                <Legend wrapperStyle={{ fontSize: 11, color: '#8892b0' }} />
              </RadarChart>
            </ResponsiveContainer>
          </div>

        </section>
      </main>

      <footer className="footer">
        Data Center Traffic Load Balancer Simulation · Built with FastAPI + React + Recharts
      </footer>
    </div>
  )
}
