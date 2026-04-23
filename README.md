# 🌐 Data Center Traffic Load Balancer — Simulation (v3)

A fully localized, real-time simulation of traffic load balancing across **5 backend nodes** routed through **3 Virtual Routers**, with support for **Dijkstra's Shortest Path** algorithm. Built with **Python FastAPI** (backend) and **React + Recharts + SVG** (frontend dashboard).

---

## 📁 Project Structure

```
Final CP/
│
├── backend/
│   ├── node.py               # Data center node (run on ports 8001–8005)
│   ├── load_balancer.py      # Central load balancer with Dijkstra (port 8000)
│   ├── traffic_generator.py  # Async traffic client (normal + spike modes)
│   └── requirements.txt      # Python dependencies
│
├── dashboard/                # React frontend (Vite)
│   ├── src/
│   │   ├── App.jsx           # Main dashboard (Overview, Nodes, Analytics, Network Map, Settings)
│   │   ├── index.css         # Design system & styles
│   │   └── main.jsx          # React entry point
│   ├── index.html
│   └── package.json
│
├── start_backend.bat         # 🚀 Starts all 6 Python servers (5 nodes + LB)
├── start_dashboard.bat       # 🚀 Starts the React dashboard
├── start_generator.bat       # 🚀 Starts the traffic generator
├── .gitignore
└── README.md
```

---

## 🧩 Architecture

```
[Traffic Generator]
        │
        ▼
[Load Balancer :8000]  ◄──► [React Dashboard :5173]
   │        │        │             (WebSocket /ws/dashboard)
   ▼        ▼        ▼
  V1       V2       V3         ← Virtual Routers (simulated)
 /  \     /  \      |
8001 8002 8003 8004 8005       ← Backend Nodes
```

### Network Topology (Link Costs = Base Latency in ms)

```
                  Load Balancer
                 /      |      \
             5ms/    5ms|    8ms\
               V1       V2       V3
             /   \    /   \      |
          10ms 15ms 10ms 12ms  10ms
          /      \  /      \    |
       8001     8002      8003  8004  8005
```

| Virtual Router | Serves Nodes        | Link to LB |
|----------------|---------------------|------------|
| **V1**         | Node-8001, Node-8002 | 5 ms       |
| **V2**         | Node-8003, Node-8004 | 5 ms       |
| **V3**         | Node-8005            | 8 ms       |

---

## ⚡ Quick Start (Windows)

### Step 1 — Install Python Dependencies
```bash
cd backend
pip install -r requirements.txt
```

### Step 2 — Start All Backend Services

**Option A: Use the batch file (easiest)**
```
Double-click: start_backend.bat
```

**Option B: Manual (6 separate terminals)**
```bash
python backend/node.py --port 8001   # Node 1 (V1 zone)
python backend/node.py --port 8002   # Node 2 (V1 zone)
python backend/node.py --port 8003   # Node 3 (V2 zone)
python backend/node.py --port 8004   # Node 4 (V2 zone)
python backend/node.py --port 8005   # Node 5 (V3 zone)
python backend/load_balancer.py      # Load Balancer
```

### Step 3 — Start the React Dashboard
```
Double-click: start_dashboard.bat
```
Or manually:
```bash
cd dashboard
npm install    # ← Required for first-time setup
npm run dev
```
Then open: **http://localhost:5173**

### Step 4 — Start the Traffic Generator
```
Double-click: start_generator.bat
```
Or manually:
```bash
python backend/traffic_generator.py
```

---

## 🔁 Load Balancing Algorithms

| Algorithm | Description |
|---|---|
| **Round Robin** | Cycles through all healthy nodes in order. Each node gets an equal share of requests regardless of current load. |
| **Least Connections** | Always routes to the node with the fewest active connections. Better for unequal workloads and traffic spikes. |
| **Dijkstra ✦ (Shortest Path)** | Runs Dijkstra's algorithm on the network topology graph. Selects the node with the **lowest total path cost** = base latency + CPU penalty. Topology-aware and congestion-adaptive. |

Switch between algorithms in real-time using the toggle in the dashboard — no restart needed.

### How Dijkstra Works Here

1. A weighted graph is built: `LB → V1/V2/V3 → Nodes`
2. Each edge has a **base latency** (e.g., LB→V2 = 5ms, V2→Node-8003 = 10ms)
3. Node edges get a **dynamic CPU penalty**: `cost += cpu_usage / 10`
4. Dijkstra runs from `LB` and finds the cheapest path to each healthy node
5. The node with the **minimum total cost** receives the request
6. The winning path is broadcast to the dashboard for visualization

**Example:** If Node-8001 has 80% CPU:
- Path cost to 8001 = 5 + 10 + (80/10) = **23ms**
- Path cost to 8003 = 5 + 10 + (say 20% CPU → 2) = **17ms** → 8003 wins ✦

---

## 🛡️ Resilience & Health Checks

- **Health Polling:** The Load Balancer sweeps all 5 nodes every 800ms
- **Auto-Failover:** If a node fails 2 consecutive health checks → marked `offline`, removed from routing pool
- **Self-Healing:** Once a node passes a health check, it's instantly restored
- **Connection Pooling:** Shared async HTTP client (httpx) for high-performance proxying
- **Dijkstra Fallback:** If topology is unreachable, falls back to Least Connections

---

## 📡 API Endpoints

### Load Balancer (port 8000)

| Method | Endpoint | Description |
|---|---|---|
| GET  | `/route` | Routes request to best backend node |
| POST | `/algorithm/round_robin` | Switch to Round Robin |
| POST | `/algorithm/least_connections` | Switch to Least Connections |
| POST | `/algorithm/dijkstra` | Switch to Dijkstra Shortest Path |
| GET  | `/status` | Current system status + Dijkstra costs + topology |
| WS   | `/ws/dashboard` | WebSocket for real-time dashboard data |

### Backend Nodes (ports 8001–8005)

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | Returns CPU%, active connections, uptime |
| GET | `/process` | Simulates request processing (50–200ms delay) |

### WebSocket Payload Fields

| Field | Description |
|---|---|
| `algorithm` | Active algorithm name |
| `requests_per_second` | Current RPS |
| `total_requests` / `total_errors` | Cumulative counters |
| `nodes` | Array of node health objects |
| `dijkstra_path` | Ordered hop list e.g. `["LB","V2","Node-8003"]` |
| `dijkstra_costs` | Cost map to each node e.g. `{"Node-8001": 17.2}` |
| `topology` | Static topology descriptor (nodes + edges) |

---

## 📊 Dashboard Features

### Overview Tab
- **Algorithm Selector** — Round Robin / Least Connections / Dijkstra ✦
- **Live Metrics** — RPS, Total Requests, Healthy Nodes, Errors
- **5 Node Cards** — CPU%, active connections, total served, status

### Nodes Tab
- **Node Rack View** — CPU load bar, connections bar, region, uptime, status indicator for all 5 nodes

### Analytics Tab
- **RPS Area Chart** — 60s rolling window
- **Active Connections Bar Chart** — per node, all 5 nodes
- **CPU Usage Progress Bars** — all 5 nodes
- **Load Distribution Bar Chart** — requests served per node over time
- **Performance Radar Chart** — CPU efficiency, connections, throughput, uptime, error rate, latency

### Network Map Tab ← NEW
- **SVG Topology Diagram** — LB → V1/V2/V3 → Nodes with edge cost labels
- **Dijkstra Path Highlight** — selected path glows cyan when Dijkstra is active
- **Node Health Indicators** — green/red dot per node, coloured by status
- **Cost Table** — shows total Dijkstra cost from LB to each node
- **Active Path Breadcrumb** — e.g. `LB → V2 → Node-8003`
- **Router Info Cards** — V1/V2/V3 details with their served nodes

### Settings Tab
- WebSocket endpoint info, algorithm selector, poll interval

---

## 🧪 Traffic Generator Profiles

| Phase | Concurrent Requests | Duration |
|---|---|---|
| Normal | 5 | 15 seconds |
| Spike ⚡ | 40 | 10 seconds |

The generator loops: `Normal → Spike → Normal → ...`

Switch to **Dijkstra ✦** and open the **Network Map** tab to watch the algorithm dynamically re-route traffic based on CPU congestion during the spike!

---

## 🛠️ Technology Stack

| Layer | Technology |
|---|---|
| Backend Nodes | Python, FastAPI, Uvicorn |
| Load Balancer | Python, FastAPI, httpx, asyncio, heapq (Dijkstra) |
| Traffic Generator | Python, httpx, asyncio |
| Frontend | React 18, Vite, Recharts |
| Charts | Recharts (AreaChart, BarChart, RadarChart) |
| Network Map | SVG (hand-drawn topology with React) |
| WebSocket | FastAPI WebSocket, browser native WebSocket API |

---

## 🗺️ Node Color Legend

| Node | Region | Color |
|---|---|---|
| Node-8001 | US-EAST  | 🔵 Cyan   |
| Node-8002 | EU-WEST  | 🟣 Purple |
| Node-8003 | AP-SOUTH | 🟢 Green  |
| Node-8004 | AP-EAST  | 🟠 Orange |
| Node-8005 | EU-NORTH | 🩷 Pink   |
