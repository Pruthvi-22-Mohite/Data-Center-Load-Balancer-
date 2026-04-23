import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  LayoutDashboard, Server, BarChart3, Settings, Zap, Box,
  CheckCircle2, XCircle, RefreshCw, AlertTriangle, ChevronRight,
  Activity, Cpu, Wifi, WifiOff, TrendingUp, Database, Shield,
  Clock, Globe, ArrowUpRight, Network
} from 'lucide-react';

import {
  LineChart, Line, BarChart, Bar, RadarChart, Radar, PolarGrid,
  PolarAngleAxis, PolarRadiusAxis, XAxis, YAxis, Tooltip,
  ResponsiveContainer, Legend, CartesianGrid, Area, AreaChart, Cell,
} from 'recharts';

// ─── History ring-buffer size ─────────────────────────────────────────────────
const MAX_HISTORY = 30;

// ─── Constants ────────────────────────────────────────────────────────────────
const WS_URL = 'ws://localhost:8000/ws/dashboard';
const NODES_META = {
  '8001': { region: 'US-EAST',  uptime: '99.9%', color: '#00e5ff', colorClass: 'text-cyan-400'   },
  '8002': { region: 'EU-WEST',  uptime: '98.5%', color: '#b388ff', colorClass: 'text-purple-400' },
  '8003': { region: 'AP-SOUTH', uptime: '97.2%', color: '#00e676', colorClass: 'text-green-400'  },
  '8004': { region: 'AP-EAST',  uptime: '98.1%', color: '#ff9100', colorClass: 'text-orange-400' },
  '8005': { region: 'EU-NORTH', uptime: '99.0%', color: '#f472b6', colorClass: 'text-pink-400'   },
};

// Example populated analytics data
const EXAMPLE_RPS_HISTORY = (() => {
  const times = ['10:00', '10:05', '10:10', '10:15', '10:20', '10:25', '10:30',
                 '10:35', '10:40', '10:45', '10:50', '10:55', '11:00'];
  const curves = [
    [1200,1400,2100,2800,2200,1600,1300,1700,3200,8000,12000,11000,12458],
    [900, 1100,1600,2000,1800,1300,1000,1400,2600,6000,9000, 8500, 9800],
  ];
  return times.map((t, i) => ({
    time: t,
    aggregate: curves[0][i],
    secondary: curves[1][i],
  }));
})();

const EXAMPLE_CONNECTIONS = [
  { node: '8001', connections: 1245, fill: '#00e5ff' },
  { node: '8002', connections: 980,  fill: '#b388ff' },
  { node: '8003', connections: 620,  fill: '#00e676' },
  { node: '8004', connections: 850,  fill: '#ff9100' },
  { node: '8005', connections: 420,  fill: '#f472b6' },
];

const EXAMPLE_CPU = [
  { node: 'Node 8001', value: 78, color: '#00e5ff' },
  { node: 'Node 8002', value: 45, color: '#b388ff' },
  { node: 'Node 8003', value: 22, color: '#00e676' },
  { node: 'Node 8004', value: 56, color: '#ff9100' },
  { node: 'Node 8005', value: 34, color: '#f472b6' },
];

const EXAMPLE_LOAD_DIST = [
  { name: 'Mon', node1: 420, node2: 380, node3: 290, node4: 310, node5: 250 },
  { name: 'Tue', node1: 560, node2: 410, node3: 340, node4: 280, node5: 300 },
  { name: 'Wed', node1: 380, node2: 500, node3: 420, node4: 350, node5: 380 },
  { name: 'Thu', node1: 620, node2: 340, node3: 280, node4: 410, node5: 320 },
  { name: 'Fri', node1: 480, node2: 460, node3: 510, node4: 390, node5: 440 },
  { name: 'Sat', node1: 320, node2: 290, node3: 380, node4: 270, node5: 310 },
  { name: 'Sun', node1: 410, node2: 520, node3: 310, node4: 330, node5: 290 },
];

const RADAR_DATA = [
  { metric: 'Throughput',  n1: 90, n2: 75, n3: 55, n4: 70, n5: 65 },
  { metric: 'Latency',     n1: 70, n2: 85, n3: 40, n4: 60, n5: 75 },
  { metric: 'CPU Eff.',    n1: 60, n2: 80, n3: 90, n4: 75, n5: 85 },
  { metric: 'Uptime',      n1: 99, n2: 98, n3: 65, n4: 95, n5: 97 },
  { metric: 'Error Rate',  n1: 95, n2: 92, n3: 70, n4: 85, n5: 90 },
  { metric: 'Connections', n1: 80, n2: 65, n3: 45, n4: 55, n5: 50 },
];

// ─── Tiny helpers ──────────────────────────────────────────────────────────────
const fmt = (n) => {
  if (n == null) return '--';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000)     return (n / 1_000).toFixed(1) + 'K';
  return String(n);
};

const fmtComma = (n) => {
  if (n == null) return '--';
  return Number(n).toLocaleString();
};

// ─── Sidebar ──────────────────────────────────────────────────────────────────
const NAV_ITEMS = [
  { id: 'overview',  label: 'Overview',    Icon: LayoutDashboard },
  { id: 'nodes',     label: 'Nodes',       Icon: Server },
  { id: 'analytics', label: 'Analytics',   Icon: BarChart3 },
  { id: 'network',   label: 'Network Map', Icon: Network },
  { id: 'settings',  label: 'Settings',    Icon: Settings },
];

function Sidebar({ activeTab, setActiveTab, wsConnected }) {
  return (
    <aside className="flex flex-col w-56 min-h-screen bg-[#0d1117] border-r border-[#21262d] shrink-0">
      {/* Brand */}
      <div className="px-5 py-5 border-b border-[#21262d]">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center">
            <Activity size={18} className="text-white" />
          </div>
          <div>
            <div className="text-sm font-bold text-white leading-tight">Admin Panel</div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="w-2 h-2 rounded-full bg-green-400 pulse-dot inline-block" />
              <span className="text-[11px] text-[#8b949e]">Load Balancer Active</span>
            </div>
          </div>
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              id={`nav-${id}`}
              onClick={() => setActiveTab(id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 cursor-pointer group
                ${active
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
                  : 'text-[#8b949e] hover:text-white hover:bg-white/5 border border-transparent'}`}
            >
              <Icon size={16} className={active ? 'text-cyan-400' : 'text-[#484f58] group-hover:text-[#8b949e]'} />
              {label}
              {active && <ChevronRight size={12} className="ml-auto text-cyan-500/60" />}
            </button>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="px-3 py-4 border-t border-[#21262d]">
        <div className="flex items-center gap-2.5 px-2 py-2 rounded-lg bg-[#161b22]">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-500 to-cyan-500 flex items-center justify-center text-white text-xs font-bold shrink-0">
            SY
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-white truncate">System</div>
            <div className="flex items-center gap-1 mt-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-green-400 inline-block" />
              <span className="text-[10px] text-green-400">Health: Good</span>
            </div>
          </div>
          <button className="text-[#484f58] hover:text-[#8b949e] transition-colors">
            <Settings size={13} />
          </button>
        </div>
        <div className="flex items-center gap-1.5 mt-2.5 px-2">
          {wsConnected
            ? <><Wifi size={11} className="text-green-400" /><span className="text-[10px] text-green-400">WS Connected</span></>
            : <><WifiOff size={11} className="text-red-400 blink" /><span className="text-[10px] text-red-400 blink">WS Disconnected</span></>
          }
        </div>
      </div>
    </aside>
  );
}

// ─── Reconnecting Banner ───────────────────────────────────────────────────────
function ReconnectBanner({ visible, countdown, retryCount, onRetry, onDismiss }) {
  if (!visible) return null;
  return (
    <div className="flex items-center gap-3 bg-amber-500/10 border border-amber-500/30 rounded-lg px-4 py-2 text-sm fade-in">
      <AlertTriangle size={15} className="text-amber-400 shrink-0 blink" />
      <span className="text-amber-300">
        Reconnecting in <span className="font-bold text-amber-200">{countdown}s</span>…
        <span className="text-amber-500 ml-1">RETRY #{retryCount}</span>
      </span>
      <button
        id="btn-retry"
        onClick={onRetry}
        className="ml-2 px-3 py-1 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 font-semibold text-xs transition-colors cursor-pointer"
      >
        RETRY
      </button>
      <button onClick={onDismiss} className="text-[#484f58] hover:text-white transition-colors ml-1 cursor-pointer">✕</button>
    </div>
  );
}

// ─── Metric Card ──────────────────────────────────────────────────────────────
function MetricCard({ label, value, Icon, iconColor, iconBg, borderColor }) {
  return (
    <div className={`bg-[#161b22] rounded-xl p-5 border ${borderColor || 'border-[#21262d]'} flex flex-col gap-3 fade-in hover:border-[#30363d] transition-colors`}>
      <div className="flex items-center justify-between">
        <span className="text-xs text-[#8b949e] uppercase tracking-widest font-semibold">{label}</span>
        <div className={`w-8 h-8 rounded-lg ${iconBg} flex items-center justify-center`}>
          <Icon size={15} className={iconColor} />
        </div>
      </div>
      <div className="text-3xl font-black text-white tracking-tight">{value}</div>
    </div>
  );
}

// ─── Node Card (Overview) ─────────────────────────────────────────────────────
function NodeCard({ nodeId, data, isUnknown }) {
  const meta = NODES_META[nodeId] || {};
  const portColors = { '8001': 'text-cyan-400', '8002': 'text-purple-400', '8003': 'text-green-400', '8004': 'text-orange-400', '8005': 'text-pink-400' };
  const cardBorders = { '8001': 'border-cyan-500/25', '8002': 'border-purple-500/25', '8003': 'border-green-500/25', '8004': 'border-orange-500/25', '8005': 'border-pink-500/25' };
  const dotColors = { '8001': 'bg-cyan-400', '8002': 'bg-purple-400', '8003': 'bg-green-400', '8004': 'bg-orange-400', '8005': 'bg-pink-400' };
  const statusColors = { '8001': 'bg-cyan-500/10 text-cyan-400', '8002': 'bg-purple-500/10 text-purple-400', '8003': 'bg-green-500/10 text-green-400', '8004': 'bg-orange-500/10 text-orange-400', '8005': 'bg-pink-500/10 text-pink-400' };

  // Backend sends 'healthy' | 'offline' | 'unknown' — treat anything that isn't
  // 'healthy' as a problem status.
  const unknownStatus = isUnknown || !data || data.status !== 'healthy';

  return (
    <div className={`relative bg-[#161b22] rounded-xl border ${cardBorders[nodeId] || 'border-[#21262d]'} p-5 flex flex-col gap-4 fade-in hover:bg-[#1c2330] transition-all duration-200`}>
      {/* Status badge */}
      <div className="absolute top-4 right-4">
        {unknownStatus
          ? <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-red-500/20 border border-red-500/40 text-red-400 uppercase tracking-wide glow-red">UNKNOWN</span>
          : <span className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wide ${statusColors[nodeId]}`}>Active</span>
        }
      </div>

      {/* Header */}
      <div className="flex items-center gap-2 pr-20">
        <span className={`w-2 h-2 rounded-full ${unknownStatus ? 'bg-red-400' : dotColors[nodeId]} ${unknownStatus ? '' : 'pulse-dot'} inline-block`} />
        <span className="font-bold text-white text-base">Node-{nodeId}</span>
      </div>

      {/* Grid */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <div>
          <div className="text-[10px] text-[#484f58] uppercase tracking-widest mb-1">CPU Usage</div>
          <div className={`text-lg font-bold ${unknownStatus ? 'text-[#484f58]' : portColors[nodeId]}`}>
            {unknownStatus ? '0.0%' : `${data?.cpu ?? 0}%`}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#484f58] uppercase tracking-widest mb-1">Active Connections</div>
          <div className={`text-lg font-bold ${unknownStatus ? 'text-[#484f58]' : 'text-white'}`}>
            {unknownStatus ? '0' : fmtComma(data?.connections)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#484f58] uppercase tracking-widest mb-1">Port</div>
          <div className={`text-lg font-bold ${portColors[nodeId]}`}>{nodeId}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#484f58] uppercase tracking-widest mb-1">Total Served</div>
          <div className={`text-lg font-bold ${unknownStatus ? 'text-[#484f58]' : 'text-white'}`}>
            {unknownStatus ? '0' : fmt(data?.total_served ?? 0)}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Node Rack Row (Nodes tab) ────────────────────────────────────────────────
function NodeRack({ nodeId, data }) {
  const meta = NODES_META[nodeId] || {};
  const isActive  = data?.status === 'healthy';
  const isUnknown = !data || data.status === 'unknown';

  const cfg = {
    '8001': { border: 'border-cyan-500/30',   glow: 'glow-cyan',   barColor: '#00e5ff', regionBg: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30' },
    '8002': { border: 'border-purple-500/30', glow: 'glow-purple', barColor: '#b388ff', regionBg: 'bg-purple-500/15 text-purple-400 border-purple-500/30' },
    '8003': { border: 'border-green-500/30',  glow: 'glow-green',  barColor: '#00e676', regionBg: 'bg-green-500/15 text-green-400 border-green-500/30' },
    '8004': { border: 'border-orange-500/30', glow: '',            barColor: '#ff9100', regionBg: 'bg-orange-500/15 text-orange-400 border-orange-500/30' },
    '8005': { border: 'border-pink-500/30',   glow: '',            barColor: '#f472b6', regionBg: 'bg-pink-500/15 text-pink-400 border-pink-500/30' },
  }[nodeId] || { border: 'border-[#21262d]', glow: '', barColor: '#8b949e', regionBg: 'bg-white/5 text-[#8b949e] border-[#21262d]' };

  const cpu = isUnknown ? null : (data?.cpu ?? 0);
  const conns = isUnknown ? null : (data?.connections ?? 0);
  const maxConns = 2000;

  const cpuColor = (v) => {
    if (v == null) return 'bg-[#21262d]';
    if (v >= 80) return 'bg-red-400';
    if (v >= 60) return 'bg-amber-400';
    return cfg.barColor.startsWith('#') ? undefined : 'bg-cyan-400';
  };

  return (
    <div className={`bg-[#161b22] border ${cfg.border} ${isActive ? cfg.glow : ''} rounded-xl p-5 flex items-center gap-5 fade-in hover:bg-[#1c2330] transition-all duration-200`}>
      {/* Icon */}
      <div className={`w-12 h-12 rounded-lg bg-[#0d1117] border ${cfg.border} flex items-center justify-center shrink-0`}>
        <Database size={22} style={{ color: cfg.barColor }} />
      </div>

      {/* Left info */}
      <div className="w-40 shrink-0">
        <div className="flex items-center gap-2 mb-1">
          <span className="font-bold text-white text-lg">Node {nodeId}</span>
        </div>
        <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold uppercase tracking-wider ${cfg.regionBg} mr-2`}>
          {meta.region || `PORT ${nodeId}`}
        </span>
        <div className="flex items-center gap-1.5 mt-2">
          <span className={`w-2 h-2 rounded-full inline-block ${isActive ? 'bg-green-400 pulse-dot' : isUnknown ? 'bg-amber-400' : 'bg-red-400'}`} />
          <span className={`text-xs ${isActive ? 'text-green-400' : isUnknown ? 'text-amber-400' : 'text-red-400'}`}>
            {isActive ? 'Active' : isUnknown ? 'Unknown' : 'Offline'}
          </span>
          <span className="text-[#484f58] text-xs">•</span>
          <span className="text-[#8b949e] text-xs">{isUnknown ? '--' : meta.uptime} Uptime</span>
        </div>
      </div>

      {/* CPU Progress */}
      <div className="flex-1">
        <div className="flex justify-between text-xs mb-1.5">
          <span className="text-[#8b949e] font-medium uppercase tracking-widest text-[10px]">CPU Load</span>
          <span className="text-white font-bold">{cpu == null ? '--' : `${cpu}%`}</span>
        </div>
        <div className="h-2 bg-[#0d1117] rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-700 progress-shimmer"
            style={{
              width: cpu == null ? '0%' : `${cpu}%`,
              background: cpu == null ? '#21262d'
                : cpu >= 80 ? 'linear-gradient(90deg,#ff5252,#ff1744)'
                : cpu >= 60 ? 'linear-gradient(90deg,#ffab40,#ff6d00)'
                : `linear-gradient(90deg,${cfg.barColor},${cfg.barColor}aa)`,
              color: cfg.barColor,
            }}
          />
        </div>
      </div>

      {/* Connections */}
      <div className="w-36 shrink-0">
        <div className="flex justify-between text-xs mb-1.5">
          <span className="text-[#8b949e] font-medium uppercase tracking-widest text-[10px]">Connections</span>
          <span className="text-white font-bold">{conns == null ? '--' : fmtComma(conns)}</span>
        </div>
        <div className="h-2 bg-[#0d1117] rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-700"
            style={{
              width: conns == null ? '0%' : `${Math.min(100, (conns / maxConns) * 100)}%`,
              background: `linear-gradient(90deg,${cfg.barColor},${cfg.barColor}aa)`,
            }}
          />
        </div>
      </div>

      {/* Details button */}
      <button
        className={`shrink-0 px-4 py-2 rounded-lg text-xs font-semibold border ${cfg.border} text-[#8b949e] hover:text-white hover:bg-white/5 transition-all duration-200 flex items-center gap-1.5 cursor-pointer`}
        id={`btn-details-${nodeId}`}
      >
        Details <ChevronRight size={13} />
      </button>
    </div>
  );
}

// ─── Progress Bar for CPU Usage in Analytics ──────────────────────────────────
function CpuBar({ label, value, color }) {
  const pct = Math.min(100, Math.max(0, Math.round(value)));
  return (
    <div className="mb-4">
      <div className="flex justify-between text-xs mb-1.5">
        <span className="text-[#8b949e]">{label}</span>
        <span className="font-bold" style={{ color }}>{pct}%</span>
      </div>
      <div className="h-2.5 bg-[#0d1117] rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-700 progress-shimmer"
          style={{ width: `${pct}%`, background: color, color }}
        />
      </div>
    </div>
  );
}

// ─── Custom Tooltip ───────────────────────────────────────────────────────────
const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-[#161b22] border border-[#21262d] rounded-lg px-3 py-2 text-xs shadow-xl">
      <div className="text-[#8b949e] mb-1 font-medium">{label}</div>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full inline-block" style={{ background: p.color || p.fill }} />
          <span className="text-[#8b949e]">{p.name}:</span>
          <span className="text-white font-bold">{fmtComma(p.value)}</span>
        </div>
      ))}
    </div>
  );
};

// ─── Overview Tab ─────────────────────────────────────────────────────────────
function OverviewTab({ liveData, algorithm, setAlgorithm }) {
  const isConnected = !!liveData;
  const nodes = liveData?.nodes || {};
  const nodeIds = ['8001', '8002', '8003', '8004', '8005'];

  const healthyCount = isConnected
    ? nodeIds.filter(id => nodes[id]?.status === 'healthy').length
    : 0;

  return (
    <div className="fade-in space-y-6">
      {/* Algorithm row */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight">Algorithm Strategy</h2>
          <p className="text-[#8b949e] text-sm mt-0.5">Select how incoming traffic is distributed across nodes.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs bg-green-500/10 border border-green-500/30 text-green-400 px-3 py-1 rounded-full font-semibold">
            Active: {algorithm === 'round_robin' ? 'Round Robin' : algorithm === 'dijkstra' ? 'Dijkstra' : 'Least Connections'}
          </span>
          <div className="flex bg-[#161b22] border border-[#21262d] rounded-xl p-1 gap-1">
            <button
              id="btn-round-robin"
              onClick={() => setAlgorithm('round_robin')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all duration-200 cursor-pointer
                ${algorithm === 'round_robin'
                  ? 'bg-[#1c2330] text-white border border-[#30363d]'
                  : 'text-[#8b949e] hover:text-white'}`}
            >
              Round Robin
            </button>
            <button
              id="btn-least-connections"
              onClick={() => setAlgorithm('least_connections')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all duration-200 cursor-pointer
                ${algorithm === 'least_connections'
                  ? 'bg-[#1c2330] text-white border border-[#30363d]'
                  : 'text-[#8b949e] hover:text-white'}`}
            >
              Least Connections
            </button>
            <button
              id="btn-dijkstra"
              onClick={() => setAlgorithm('dijkstra')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all duration-200 cursor-pointer
                ${algorithm === 'dijkstra'
                  ? 'bg-[#1c2330] text-cyan-400 border border-cyan-500/40'
                  : 'text-[#8b949e] hover:text-white'}`}
            >
              Dijkstra ✦
            </button>
          </div>
        </div>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-4 gap-4">
        <MetricCard
          label="Requests / sec"
          value={isConnected ? fmtComma(liveData.global_rps) : '1,245'}
          Icon={Zap}
          iconColor="text-cyan-400"
          iconBg="bg-cyan-500/10"
          borderColor="border-cyan-500/20"
        />
        <MetricCard
          label="Total Requests"
          value={isConnected ? fmt(liveData.total_requests) : '8.4M'}
          Icon={Box}
          iconColor="text-purple-400"
          iconBg="bg-purple-500/10"
          borderColor="border-purple-500/20"
        />
        <MetricCard
          label="Healthy Nodes"
          value={isConnected ? `${healthyCount}/5` : '5/5'}
          Icon={CheckCircle2}
          iconColor="text-green-400"
          iconBg="bg-green-500/10"
          borderColor="border-green-500/20"
        />
        <MetricCard
          label="Total Errors"
          value={isConnected ? fmtComma(liveData.total_errors) : '12'}
          Icon={XCircle}
          iconColor="text-red-400"
          iconBg="bg-red-500/10"
          borderColor="border-red-500/20"
        />
      </div>

      {/* Nodes section */}
      <div>
        <h3 className="text-lg font-bold text-white mb-4">
          {isConnected ? 'Active Backend Nodes' : 'Backend Nodes'}
        </h3>
        <div className="grid grid-cols-3 gap-4 xl:grid-cols-5">
          {nodeIds.map(id => (
            <NodeCard
              key={id}
              nodeId={id}
              data={nodes[id]}
              isUnknown={!isConnected}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Nodes Tab ────────────────────────────────────────────────────────────────
function NodesTab({ liveData }) {
  const nodes = liveData?.nodes || {};
  const nodeIds = ['8001', '8002', '8003', '8004', '8005'];
  const healthyCount = nodeIds.filter(id => nodes[id]?.status === 'healthy').length;

  return (
    <div className="fade-in space-y-6">
      {/* Header metrics */}
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight">Node Management</h2>
          <p className="text-[#8b949e] text-sm mt-1">
            Monitor and orchestrate your backend cluster. System is{' '}
            <span className="text-cyan-400 font-semibold">currently routing traffic</span>{' '}
            optimally across available resources.
          </p>
        </div>
        <div className="flex items-stretch gap-3">
          <div className="bg-[#161b22] border border-[#21262d] rounded-xl px-5 py-3 text-center">
            <div className="text-[10px] text-[#8b949e] uppercase tracking-widest mb-1">Active Nodes</div>
            <div className="text-2xl font-black text-white">
              {liveData ? healthyCount : '--'}
              <span className="text-[#484f58] font-medium text-lg"> / 5</span>
            </div>
          </div>
          <div className="bg-[#161b22] border border-green-500/30 rounded-xl px-5 py-3 text-center glow-green">
            <div className="text-[10px] text-[#8b949e] uppercase tracking-widest mb-1">System Health</div>
            <div className="flex items-center gap-2 justify-center">
              <span className="w-2 h-2 rounded-full bg-green-400 pulse-dot inline-block" />
              <span className="text-green-400 font-bold text-lg">Good</span>
            </div>
          </div>
        </div>
      </div>

      {/* Rack rows */}
      <div className="space-y-4">
        {nodeIds.map(id => (
          <NodeRack key={id} nodeId={id} data={nodes[id]} />
        ))}
      </div>
    </div>
  );
}

// ─── Analytics Tab ────────────────────────────────────────────────────────────
function AnalyticsTab({ liveData, rpsHistory, loadHistory, onRetry }) {
  const nodes = liveData?.nodes || {};
  const rps = liveData?.global_rps ?? 0;

  // Connections bar data — live or example
  const connData = liveData
    ? [
        { node: '8001', connections: nodes['8001']?.connections || 0, fill: '#00e5ff' },
        { node: '8002', connections: nodes['8002']?.connections || 0, fill: '#b388ff' },
        { node: '8003', connections: nodes['8003']?.connections || 0, fill: '#00e676' },
        { node: '8004', connections: nodes['8004']?.connections || 0, fill: '#ff9100' },
        { node: '8005', connections: nodes['8005']?.connections || 0, fill: '#f472b6' },
      ]
    : EXAMPLE_CONNECTIONS;

  // CPU progress bars — live or example
  const cpuData = liveData
    ? [
        { node: 'Node 8001', value: nodes['8001']?.cpu ?? 0, color: '#00e5ff' },
        { node: 'Node 8002', value: nodes['8002']?.cpu ?? 0, color: '#b388ff' },
        { node: 'Node 8003', value: nodes['8003']?.cpu ?? 0, color: '#00e676' },
        { node: 'Node 8004', value: nodes['8004']?.cpu ?? 0, color: '#ff9100' },
        { node: 'Node 8005', value: nodes['8005']?.cpu ?? 0, color: '#f472b6' },
      ]
    : EXAMPLE_CPU;

  // RPS area chart — use live rolling buffer or example placeholder
  const chartHistory = (rpsHistory && rpsHistory.length > 0) ? rpsHistory : EXAMPLE_RPS_HISTORY;

  // Load distribution — rolling time-series of per-node request deltas
  const loadDist = (loadHistory && loadHistory.length > 0) ? loadHistory : EXAMPLE_LOAD_DIST;

  // Radar — derive sensible 0-100 scores from live metrics
  const maxConns = 50;
  const n1cpu = nodes['8001']?.cpu ?? 0;
  const n2cpu = nodes['8002']?.cpu ?? 0;
  const n3cpu = nodes['8003']?.cpu ?? 0;
  const n4cpu = nodes['8004']?.cpu ?? 0;
  const n5cpu = nodes['8005']?.cpu ?? 0;
  const n1ok = nodes['8001']?.status === 'healthy';
  const n2ok = nodes['8002']?.status === 'healthy';
  const n3ok = nodes['8003']?.status === 'healthy';
  const n4ok = nodes['8004']?.status === 'healthy';
  const n5ok = nodes['8005']?.status === 'healthy';

  const radarData = [
    {
      metric: 'CPU Eff.',
      n1: liveData ? Math.max(0, 100 - n1cpu) : 60,
      n2: liveData ? Math.max(0, 100 - n2cpu) : 80,
      n3: liveData ? Math.max(0, 100 - n3cpu) : 90,
      n4: liveData ? Math.max(0, 100 - n4cpu) : 70,
      n5: liveData ? Math.max(0, 100 - n5cpu) : 75,
    },
    {
      metric: 'Connections',
      n1: liveData ? Math.min(100, ((nodes['8001']?.connections || 0) / maxConns) * 100) : 80,
      n2: liveData ? Math.min(100, ((nodes['8002']?.connections || 0) / maxConns) * 100) : 65,
      n3: liveData ? Math.min(100, ((nodes['8003']?.connections || 0) / maxConns) * 100) : 45,
      n4: liveData ? Math.min(100, ((nodes['8004']?.connections || 0) / maxConns) * 100) : 55,
      n5: liveData ? Math.min(100, ((nodes['8005']?.connections || 0) / maxConns) * 100) : 40,
    },
    {
      metric: 'Throughput',
      n1: liveData ? Math.min(100, rps > 0 ? 80 : 0) : 90,
      n2: liveData ? Math.min(100, rps > 0 ? 75 : 0) : 75,
      n3: liveData ? Math.min(100, rps > 0 ? 60 : 0) : 55,
      n4: liveData ? Math.min(100, rps > 0 ? 70 : 0) : 68,
      n5: liveData ? Math.min(100, rps > 0 ? 65 : 0) : 60,
    },
    {
      metric: 'Uptime',
      n1: liveData ? (n1ok ? 99 : 5) : 99,
      n2: liveData ? (n2ok ? 98 : 5) : 98,
      n3: liveData ? (n3ok ? 95 : 5) : 65,
      n4: liveData ? (n4ok ? 97 : 5) : 97,
      n5: liveData ? (n5ok ? 99 : 5) : 99,
    },
    {
      metric: 'Error Rate',
      n1: liveData ? (n1ok ? 95 : 10) : 95,
      n2: liveData ? (n2ok ? 92 : 10) : 92,
      n3: liveData ? (n3ok ? 90 : 10) : 70,
      n4: liveData ? (n4ok ? 93 : 10) : 93,
      n5: liveData ? (n5ok ? 96 : 10) : 96,
    },
    {
      metric: 'Latency',
      n1: liveData ? Math.max(5, 100 - n1cpu) : 70,
      n2: liveData ? Math.max(5, 100 - n2cpu) : 85,
      n3: liveData ? Math.max(5, 100 - n3cpu) : 40,
      n4: liveData ? Math.max(5, 100 - n4cpu) : 65,
      n5: liveData ? Math.max(5, 100 - n5cpu) : 78,
    },
  ];

  return (
    <div className="fade-in space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight">System Analytics</h2>
          <p className="text-[#8b949e] text-sm mt-1">Real-time performance metrics across active nodes.</p>
        </div>
        <div className="flex items-center gap-4">
          {/* Legend */}
          <div className="flex items-center gap-3 text-xs flex-wrap">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-cyan-400 inline-block" /> Node 8001</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-purple-400 inline-block" /> Node 8002</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-green-400 inline-block" /> Node 8003</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-orange-400 inline-block" /> Node 8004</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-pink-400 inline-block" /> Node 8005</span>
          </div>
          <button
            id="btn-analytics-retry"
            onClick={onRetry}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#161b22] border border-[#21262d] text-sm text-[#8b949e] hover:text-white hover:border-[#30363d] transition-all cursor-pointer"
          >
            <RefreshCw size={14} className="text-[#484f58]" /> Retry
          </button>
        </div>
      </div>

      {/* RPS Line Chart */}
      <div className="bg-[#161b22] border border-[#21262d] rounded-xl p-5">
        <div className="flex items-start justify-between mb-4">
          <div>
            <div className="font-bold text-white text-base">Requests Per Second</div>
            <div className="text-xs text-[#8b949e] mt-0.5">Aggregate traffic load across all zones</div>
          </div>
          <div className="text-right">
            <div className="text-4xl font-black text-white tracking-tight">{fmtComma(rps)}</div>
            <div className="flex items-center gap-1 justify-end mt-1">
              <ArrowUpRight size={12} className="text-green-400" />
              <span className="text-xs text-green-400 font-semibold">+4.2%</span>
            </div>
          </div>
        </div>
        <ResponsiveContainer width="100%" height={200}>
          <AreaChart data={chartHistory} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="gradCyan" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#00e5ff" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#00e5ff" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gradPurple" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#b388ff" stopOpacity={0.15} />
                <stop offset="95%" stopColor="#b388ff" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#21262d" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="time" tick={{ fill: '#484f58', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: '#484f58', fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={v => fmt(v)} />
            <Tooltip content={<CustomTooltip />} />
            <Area type="monotone" dataKey="aggregate" stroke="#00e5ff" strokeWidth={2.5} fill="url(#gradCyan)" name="RPS" dot={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* Bottom row */}
      <div className="grid grid-cols-2 gap-4">
        {/* Active Connections Bar Chart */}
        <div className="bg-[#161b22] border border-[#21262d] rounded-xl p-5">
          <div className="font-bold text-white text-base mb-1">Active Connections per Node</div>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={connData} margin={{ top: 5, right: 5, left: -20, bottom: 5 }} barCategoryGap="30%">
              <CartesianGrid stroke="#21262d" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="node" tick={{ fill: '#8b949e', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: '#484f58', fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={v => fmtComma(v)} />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="connections" name="Connections" radius={[4, 4, 0, 0]}>
                {connData.map((entry, i) => (
                  <Cell key={i} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* CPU Usage Progress Bars */}
        <div className="bg-[#161b22] border border-[#21262d] rounded-xl p-5">
          <div className="font-bold text-white text-base mb-5">CPU Usage</div>
          {cpuData.map(({ node, value, color }) => (
            <CpuBar key={node} label={node} value={value} color={color} />
          ))}
        </div>
      </div>

      {/* Third row */}
      <div className="grid grid-cols-2 gap-4">
        {/* Load Distribution — rolling time-series of per-node req deltas */}
        <div className="bg-[#161b22] border border-[#21262d] rounded-xl p-5">
          <div className="font-bold text-white text-base mb-1">Load Distribution</div>
          <div className="text-xs text-[#8b949e] mb-4">Requests served per node over time</div>
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={loadDist} margin={{ top: 5, right: 5, left: -20, bottom: 5 }} barCategoryGap="25%">
              <CartesianGrid stroke="#21262d" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: '#8b949e', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: '#484f58', fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={v => fmt(v)} />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="node1" name="Node 8001" stackId="a" fill="#00e5ff" radius={[0,0,0,0]} />
              <Bar dataKey="node2" name="Node 8002" stackId="a" fill="#b388ff" radius={[0,0,0,0]} />
              <Bar dataKey="node3" name="Node 8003" stackId="a" fill="#00e676" radius={[0,0,0,0]} />
              <Bar dataKey="node4" name="Node 8004" stackId="a" fill="#ff9100" radius={[0,0,0,0]} />
              <Bar dataKey="node5" name="Node 8005" stackId="a" fill="#f472b6" radius={[4,4,0,0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Performance Radar */}
        <div className="bg-[#161b22] border border-[#21262d] rounded-xl p-5">
          <div className="font-bold text-white text-base mb-1">Performance Radar</div>
          <div className="text-xs text-[#8b949e] mb-2">Cross-section of node capabilities</div>
          <ResponsiveContainer width="100%" height={210}>
            <RadarChart data={radarData} margin={{ top: 5, right: 25, left: 25, bottom: 5 }}>
              <PolarGrid stroke="#21262d" />
              <PolarAngleAxis dataKey="metric" tick={{ fill: '#8b949e', fontSize: 10 }} />
              <PolarRadiusAxis angle={30} domain={[0, 100]} tick={false} axisLine={false} />
              <Radar name="Node 8001" dataKey="n1" stroke="#00e5ff" fill="#00e5ff" fillOpacity={0.10} strokeWidth={1.5} />
              <Radar name="Node 8002" dataKey="n2" stroke="#b388ff" fill="#b388ff" fillOpacity={0.10} strokeWidth={1.5} />
              <Radar name="Node 8003" dataKey="n3" stroke="#00e676" fill="#00e676" fillOpacity={0.10} strokeWidth={1.5} />
              <Radar name="Node 8004" dataKey="n4" stroke="#ff9100" fill="#ff9100" fillOpacity={0.10} strokeWidth={1.5} />
              <Radar name="Node 8005" dataKey="n5" stroke="#f472b6" fill="#f472b6" fillOpacity={0.10} strokeWidth={1.5} />
              <Tooltip content={<CustomTooltip />} />
            </RadarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

// ─── Settings Tab ─────────────────────────────────────────────────────────────
function SettingsTab({ algorithm, setAlgorithm }) {
  return (
    <div className="fade-in space-y-6">
      <div>
        <h2 className="text-2xl font-black text-white tracking-tight">Settings</h2>
        <p className="text-[#8b949e] text-sm mt-1">Configure load balancer behavior and connections.</p>
      </div>

      <div className="bg-[#161b22] border border-[#21262d] rounded-xl p-6 space-y-5">
        <h3 className="text-base font-bold text-white border-b border-[#21262d] pb-3">Load Balancing</h3>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-white">Algorithm</div>
            <div className="text-xs text-[#8b949e] mt-0.5">How traffic is routed to backend nodes</div>
          </div>
          <div className="flex bg-[#0d1117] border border-[#21262d] rounded-xl p-1 gap-1">
            <button
              id="settings-btn-round-robin"
              onClick={() => setAlgorithm('round_robin')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all duration-200 cursor-pointer
                ${algorithm === 'round_robin' ? 'bg-[#161b22] text-cyan-400 border border-cyan-500/30' : 'text-[#8b949e] hover:text-white'}`}
            >
              Round Robin
            </button>
            <button
              id="settings-btn-least-conn"
              onClick={() => setAlgorithm('least_connections')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all duration-200 cursor-pointer
                ${algorithm === 'least_connections' ? 'bg-[#161b22] text-cyan-400 border border-cyan-500/30' : 'text-[#8b949e] hover:text-white'}`}
            >
              Least Connections
            </button>
            <button
              id="settings-btn-dijkstra"
              onClick={() => setAlgorithm('dijkstra')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all duration-200 cursor-pointer
                ${algorithm === 'dijkstra' ? 'bg-[#161b22] text-cyan-400 border border-cyan-500/30' : 'text-[#8b949e] hover:text-white'}`}
            >
              Dijkstra ✦
            </button>
          </div>
        </div>
      </div>

      <div className="bg-[#161b22] border border-[#21262d] rounded-xl p-6 space-y-5">
        <h3 className="text-base font-bold text-white border-b border-[#21262d] pb-3">Connection</h3>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-white">WebSocket Endpoint</div>
            <div className="text-xs text-[#8b949e] mt-0.5 font-mono">{WS_URL}</div>
          </div>
          <span className="text-xs px-2.5 py-1 rounded-full bg-green-500/10 border border-green-500/30 text-green-400 font-semibold">Read-only</span>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-white">Poll Interval</div>
            <div className="text-xs text-[#8b949e] mt-0.5">Reconnect delay on failure</div>
          </div>
          <span className="text-xs px-2.5 py-1 rounded bg-[#0d1117] border border-[#21262d] text-[#8b949e] font-mono">4 seconds</span>
        </div>
      </div>
    </div>
  );
}

// ─── Network Map Tab ──────────────────────────────────────────────────────────
const TOPO_NODES = {
  LB:        { x: 400, y: 55,  label: 'Load Balancer', type: 'lb' },
  V1:        { x: 160, y: 215, label: 'Router V1',     type: 'router' },
  V2:        { x: 400, y: 215, label: 'Router V2',     type: 'router' },
  V3:        { x: 640, y: 215, label: 'Router V3',     type: 'router' },
  'Node-8001': { x: 60,  y: 385, label: 'Node 8001', port: '8001', type: 'node' },
  'Node-8002': { x: 250, y: 385, label: 'Node 8002', port: '8002', type: 'node' },
  'Node-8003': { x: 370, y: 385, label: 'Node 8003', port: '8003', type: 'node' },
  'Node-8004': { x: 510, y: 385, label: 'Node 8004', port: '8004', type: 'node' },
  'Node-8005': { x: 640, y: 385, label: 'Node 8005', port: '8005', type: 'node' },
};
const TOPO_EDGES = [
  { from: 'LB', to: 'V1', cost: 5 },
  { from: 'LB', to: 'V2', cost: 5 },
  { from: 'LB', to: 'V3', cost: 8 },
  { from: 'V1', to: 'Node-8001', cost: 10 },
  { from: 'V1', to: 'Node-8002', cost: 15 },
  { from: 'V2', to: 'Node-8003', cost: 10 },
  { from: 'V2', to: 'Node-8004', cost: 12 },
  { from: 'V3', to: 'Node-8005', cost: 10 },
];
const NODE_COLORS = { '8001': '#00e5ff', '8002': '#b388ff', '8003': '#00e676', '8004': '#ff9100', '8005': '#f472b6' };

function NetworkMapTab({ liveData, algorithm }) {
  const nodesMap  = liveData?.nodes    || {};
  const djPath    = liveData?.dijkstra_path  || [];
  const djCosts   = liveData?.dijkstra_costs || {};
  const isDijkstra = algorithm === 'dijkstra';

  const isPathEdge = (a, b) => {
    for (let i = 0; i < djPath.length - 1; i++)
      if ((djPath[i] === a && djPath[i+1] === b) || (djPath[i] === b && djPath[i+1] === a)) return true;
    return false;
  };
  const isPathNode = (id) => djPath.includes(id);

  const nodeStatus = (port) => nodesMap[port]?.status ?? 'unknown';
  const statusColor = (port) => {
    const s = nodeStatus(port);
    if (s === 'healthy') return NODE_COLORS[port] || '#8b949e';
    if (s === 'offline') return '#ff5252';
    return '#484f58';
  };

  return (
    <div className="fade-in space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight">Network Topology Map</h2>
          <p className="text-[#8b949e] text-sm mt-1">
            LB → Virtual Routers (V1/V2/V3) → Backend Nodes. Edge weights = base latency (ms).
            {isDijkstra && <span className="text-cyan-400 font-semibold ml-2">✦ Dijkstra path highlighted</span>}
          </p>
        </div>
        <div className="flex gap-3 text-xs">
          {[['LB','bg-blue-500'],['Router','bg-amber-500'],['Node','bg-[#21262d]'],['Active Path','bg-cyan-500']].map(([l,c])=>(
            <span key={l} className="flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-full ${c} inline-block`}/>
              <span className="text-[#8b949e]">{l}</span>
            </span>
          ))}
        </div>
      </div>

      {/* SVG Topology */}
      <div className="bg-[#0d1117] border border-[#21262d] rounded-xl p-4">
        <svg viewBox="0 0 760 460" className="w-full" style={{ maxHeight: 420 }}>
          {/* Edges */}
          {TOPO_EDGES.map(({ from, to, cost }) => {
            const f = TOPO_NODES[from], t = TOPO_NODES[to];
            const active = isDijkstra && isPathEdge(from, to);
            const mx = (f.x + t.x) / 2, my = (f.y + t.y) / 2;
            return (
              <g key={`${from}-${to}`}>
                <line
                  x1={f.x} y1={f.y} x2={t.x} y2={t.y}
                  stroke={active ? '#00e5ff' : '#21262d'}
                  strokeWidth={active ? 3 : 1.5}
                  strokeDasharray={active ? '0' : '6 4'}
                  style={active ? { filter: 'drop-shadow(0 0 6px #00e5ff)' } : {}}
                />
                <rect x={mx-14} y={my-9} width={28} height={16} rx={4} fill="#161b22" stroke={active?'#00e5ff33':'#21262d'} strokeWidth={1}/>
                <text x={mx} y={my+4} textAnchor="middle" fill={active?'#00e5ff':'#484f58'} fontSize={10} fontWeight="600">{cost}ms</text>
              </g>
            );
          })}

          {/* Nodes */}
          {Object.entries(TOPO_NODES).map(([id, nd]) => {
            const isLB     = nd.type === 'lb';
            const isRouter = nd.type === 'router';
            const isNode   = nd.type === 'node';
            const port     = nd.port;
            const active   = isDijkstra && isPathNode(id);
            const color    = isLB ? '#3b82f6' : isRouter ? '#f59e0b' : statusColor(port);
            const cost     = djCosts[id];
            const r        = isLB ? 34 : isRouter ? 28 : 26;

            return (
              <g key={id}>
                {active && <circle cx={nd.x} cy={nd.y} r={r+8} fill={color} opacity={0.15}/>}
                <circle
                  cx={nd.x} cy={nd.y} r={r}
                  fill={active ? `${color}22` : '#161b22'}
                  stroke={active ? color : '#30363d'}
                  strokeWidth={active ? 2.5 : 1.5}
                  style={active ? { filter: `drop-shadow(0 0 8px ${color})` } : {}}
                />
                {isLB && (
                  <text x={nd.x} y={nd.y+5} textAnchor="middle" fill="#60a5fa" fontSize={11} fontWeight="800">LB</text>
                )}
                {isRouter && (
                  <text x={nd.x} y={nd.y+5} textAnchor="middle" fill={active?color:'#f59e0b'} fontSize={11} fontWeight="800">{id}</text>
                )}
                {isNode && (
                  <>
                    <text x={nd.x} y={nd.y+4} textAnchor="middle" fill={active?color:statusColor(port)} fontSize={10} fontWeight="700">{port}</text>
                    {cost !== undefined && isDijkstra && (
                      <text x={nd.x} y={nd.y+36} textAnchor="middle" fill={active?color:'#484f58'} fontSize={9}>{cost.toFixed(1)}ms</text>
                    )}
                  </>
                )}
                <text x={nd.x} y={nd.y + r + 16} textAnchor="middle" fill={active?'#e6edf3':'#8b949e'} fontSize={10} fontWeight={active?'700':'400'}>{nd.label}</text>
                {isNode && nodeStatus(port) !== 'unknown' && (
                  <circle
                    cx={nd.x + r - 5} cy={nd.y - r + 5} r={5}
                    fill={nodeStatus(port)==='healthy'?'#00e676':'#ff5252'}
                  />
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Node Cost Table — shown only in Dijkstra mode */}
      {isDijkstra && (
        <div className="bg-[#161b22] border border-[#21262d] rounded-xl p-5">
          <div className="font-bold text-white text-base mb-4">Dijkstra Shortest Path Costs from LB</div>
          <div className="grid grid-cols-5 gap-3">
            {['8001','8002','8003','8004','8005'].map(port => {
              const cost = djCosts[`Node-${port}`];
              const active = djPath.includes(`Node-${port}`);
              const col = NODE_COLORS[port];
              return (
                <div key={port} className={`rounded-lg p-3 border text-center transition-all ${active?'border-cyan-500/50 bg-cyan-500/10':'border-[#30363d] bg-[#0d1117]'}`}>
                  <div className="text-[10px] uppercase tracking-widest mb-1" style={{color:col}}>Node {port}</div>
                  <div className="text-lg font-black text-white">{cost != null ? `${cost.toFixed(1)}ms` : '--'}</div>
                  {active && <div className="text-[9px] text-cyan-400 mt-1 font-bold">✦ SELECTED</div>}
                </div>
              );
            })}
          </div>
          {djPath.length > 0 && (
            <div className="mt-4 pt-4 border-t border-[#21262d] flex items-center gap-2 text-sm">
              <span className="text-[#8b949e]">Active path:</span>
              {djPath.map((hop, i) => (
                <span key={i} className="flex items-center gap-1">
                  {i > 0 && <span className="text-[#484f58]">→</span>}
                  <span className="px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 text-xs font-bold">{hop}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Topology Info Cards */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { router: 'V1', nodes: ['Node-8001 (10ms)', 'Node-8002 (15ms)'], link: '5ms from LB', color: 'border-cyan-500/25 text-cyan-400' },
          { router: 'V2', nodes: ['Node-8003 (10ms)', 'Node-8004 (12ms)'], link: '5ms from LB', color: 'border-purple-500/25 text-purple-400' },
          { router: 'V3', nodes: ['Node-8005 (10ms)'],                     link: '8ms from LB', color: 'border-green-500/25 text-green-400' },
        ].map(({ router, nodes, link, color }) => (
          <div key={router} className={`bg-[#161b22] border ${color.split(' ')[0]} rounded-xl p-4`}>
            <div className={`text-base font-black mb-1 ${color.split(' ')[1]}`}>Virtual Router {router}</div>
            <div className="text-[10px] text-[#484f58] uppercase tracking-widest mb-3">{link}</div>
            {nodes.map(n => <div key={n} className="text-sm text-[#8b949e] py-0.5">→ {n}</div>)}
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Root App ─────────────────────────────────────────────────────────────────
export default function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [liveData, setLiveData] = useState(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [algorithm, setAlgorithm] = useState('round_robin');
  const [reconnecting, setReconnecting] = useState(false);
  const [countdown, setCountdown] = useState(4);
  const [retryCount, setRetryCount] = useState(0);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [rpsHistory, setRpsHistory] = useState([]);
  const [loadHistory, setLoadHistory] = useState([]);

  const wsRef = useRef(null);
  const countdownRef = useRef(null);
  const retryTimerRef = useRef(null);
  const mountedRef = useRef(true);
  // Rolling buffer refs — avoids stale-closure issues inside ws.onmessage
  const rpsHistoryRef  = useRef([]);
  const loadHistoryRef = useRef([]);
  // Previous total_served per node — to compute per-tick deltas
  const loadPrevRef    = useRef({ '8001': 0, '8002': 0, '8003': 0, '8004': 0, '8005': 0 });

  const startCountdown = useCallback((retries) => {
    if (!mountedRef.current) return;
    setReconnecting(true);
    setBannerDismissed(false);
    setCountdown(4);
    setRetryCount(retries);

    let c = 4;
    countdownRef.current = setInterval(() => {
      c -= 1;
      if (!mountedRef.current) { clearInterval(countdownRef.current); return; }
      setCountdown(c);
      if (c <= 0) { clearInterval(countdownRef.current); }
    }, 1000);
  }, []);

  const connect = useCallback(() => {
    if (!mountedRef.current) return;
    if (wsRef.current) {
      try { wsRef.current.close(); } catch {}
    }
    clearInterval(countdownRef.current);
    clearTimeout(retryTimerRef.current);

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!mountedRef.current) return;
      setWsConnected(true);
      setReconnecting(false);
      setBannerDismissed(false);
      setRetryCount(0);
    };

    ws.onmessage = (ev) => {
      if (!mountedRef.current) return;
      try {
        const raw = JSON.parse(ev.data);
        // Backend sends nodes as an array; convert to port-keyed map for the UI.
        const nodesMap = {};
        if (Array.isArray(raw.nodes)) {
          raw.nodes.forEach(n => {
            const port = String(n.port);
            nodesMap[port] = {
              status: n.status,
              cpu: n.cpu_usage ?? 0,
              connections: n.active_connections ?? 0,
              total_served: n.total_requests_served ?? 0,
            };
          });
        }
        // Normalise field names to what the UI components expect.
        const payload = {
          ...raw,
          nodes: nodesMap,
          global_rps: raw.requests_per_second ?? raw.global_rps ?? 0,
        };
        setLiveData(payload);

        // Build time label for history points
        const now = new Date();
        const timeLabel = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;

        // ── RPS rolling buffer ───────────────────────────────────────────────
        const rpsPoint = { time: timeLabel, aggregate: payload.global_rps };
        const nextRps = [...rpsHistoryRef.current, rpsPoint].slice(-MAX_HISTORY);
        rpsHistoryRef.current = nextRps;
        setRpsHistory([...nextRps]);

        // ── Load-distribution rolling buffer (per-node request deltas) ───────
        const prev = loadPrevRef.current;
        const s1 = nodesMap['8001']?.total_served ?? 0;
        const s2 = nodesMap['8002']?.total_served ?? 0;
        const s3 = nodesMap['8003']?.total_served ?? 0;
        const s4 = nodesMap['8004']?.total_served ?? 0;
        const s5 = nodesMap['8005']?.total_served ?? 0;
        const loadPoint = {
          name: timeLabel,
          node1: Math.max(0, s1 - prev['8001']),
          node2: Math.max(0, s2 - prev['8002']),
          node3: Math.max(0, s3 - prev['8003']),
          node4: Math.max(0, s4 - prev['8004']),
          node5: Math.max(0, s5 - prev['8005']),
        };
        loadPrevRef.current = { '8001': s1, '8002': s2, '8003': s3, '8004': s4, '8005': s5 };
        // Only add if there was any actual traffic this tick
        if (loadPoint.node1 + loadPoint.node2 + loadPoint.node3 + loadPoint.node4 + loadPoint.node5 > 0) {
          const nextLoad = [...loadHistoryRef.current, loadPoint].slice(-MAX_HISTORY);
          loadHistoryRef.current = nextLoad;
          setLoadHistory([...nextLoad]);
        }

        // Backend sends 'algorithm' (not 'active_algorithm')
        if (raw.algorithm) {
          const alg = raw.algorithm.toLowerCase().replace(/\s+/g, '_');
          if (alg.includes('dijkstra'))       setAlgorithm('dijkstra');
          else if (alg.includes('least'))     setAlgorithm('least_connections');
          else                                setAlgorithm('round_robin');
        }
      } catch {}
    };

    ws.onerror = () => {};

    ws.onclose = () => {
      if (!mountedRef.current) return;
      setWsConnected(false);
      setRetryCount(prev => {
        const next = prev + 1;
        startCountdown(next);
        retryTimerRef.current = setTimeout(() => {
          if (mountedRef.current) connect();
        }, 4000);
        return next;
      });
    };
  }, [startCountdown]);

  useEffect(() => {
    mountedRef.current = true;
    connect();
    return () => {
      mountedRef.current = false;
      clearInterval(countdownRef.current);
      clearTimeout(retryTimerRef.current);
      if (wsRef.current) try { wsRef.current.close(); } catch {}
    };
  }, [connect]);

  const handleRetry = () => {
    clearInterval(countdownRef.current);
    clearTimeout(retryTimerRef.current);
    setReconnecting(false);
    connect();
  };

  // POST the algorithm change to the backend, then update local state.
  const handleSetAlgorithm = useCallback((algo) => {
    setAlgorithm(algo);
    fetch(`http://localhost:8000/algorithm/${algo}`, { method: 'POST' }).catch(() => {});
  }, []);

  const renderTab = () => {
    switch (activeTab) {
      case 'overview':  return <OverviewTab liveData={liveData} algorithm={algorithm} setAlgorithm={handleSetAlgorithm} />;
      case 'nodes':     return <NodesTab liveData={liveData} />;
      case 'analytics': return <AnalyticsTab liveData={liveData} rpsHistory={rpsHistory} loadHistory={loadHistory} onRetry={handleRetry} />;
      case 'network':   return <NetworkMapTab liveData={liveData} algorithm={algorithm} />;
      case 'settings':  return <SettingsTab algorithm={algorithm} setAlgorithm={handleSetAlgorithm} />;
      default:          return null;
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-[#0d1117]">
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} wsConnected={wsConnected} />

      {/* Main */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="flex items-center justify-between px-8 py-4 border-b border-[#21262d] bg-[#0d1117] shrink-0">
          <div>
            <h1 className="text-lg font-bold text-white">Traffic Load Balancer</h1>
            <p className="text-xs text-[#484f58]">Data Center Simulation</p>
          </div>
          <div className="flex items-center gap-3">
            {reconnecting && !bannerDismissed && (
              <ReconnectBanner
                visible
                countdown={countdown}
                retryCount={retryCount}
                onRetry={handleRetry}
                onDismiss={() => setBannerDismissed(true)}
              />
            )}
            <button
              id="btn-refresh-header"
              onClick={handleRetry}
              className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#161b22] border border-[#21262d] text-[#8b949e] hover:text-white hover:border-[#30363d] transition-all cursor-pointer"
              title="Reconnect WebSocket"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </header>

        {/* Content */}
        <main className="flex-1 overflow-y-auto p-8">
          {renderTab()}
        </main>
      </div>
    </div>
  );
}
