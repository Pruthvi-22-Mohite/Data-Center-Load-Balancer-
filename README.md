# 🌐 Data Center Traffic Load Balancer — Simulation

A fully localized, real-time simulation of traffic load balancing across multiple data center nodes. Built with **Python FastAPI** (backend) and **React + Recharts** (frontend dashboard).

---

## 📁 Project Structure

```
Final CP/
│
├── backend/
│   ├── node.py               # Data center node (run on multiple ports)
│   ├── load_balancer.py      # Central load balancer (port 8000)
│   ├── traffic_generator.py  # Async traffic client (normal + spike modes)
│   └── requirements.txt      # Python dependencies
│
├── dashboard/                # React frontend (Vite)
│   ├── src/
│   │   ├── App.jsx           # Main dashboard component
│   │   ├── index.css         # Design system & styles
│   │   └── main.jsx          # React entry point
│   ├── index.html
│   └── package.json
│
├── start_backend.bat         # 🚀 Starts all 4 Python servers
├── start_dashboard.bat       # 🚀 Starts the React dashboard
├── start_generator.bat       # 🚀 Starts the traffic generator
├── .gitignore                # 🛡️ Global git ignore rules
└── README.md
```

---

## 🧩 Architecture

```
[Traffic Generator] ──► [Load Balancer :8000] ──► [Node :8001]
                                │                ──► [Node :8002]
                                │                ──► [Node :8003]
                                │
                        [WebSocket /ws/dashboard]
                                │
                         [React Dashboard :5173]
```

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

**Option B: Manual (4 separate terminals)**
```bash
# Terminal 1
python backend/node.py --port 8001

# Terminal 2
python backend/node.py --port 8002

# Terminal 3
python backend/node.py --port 8003

# Terminal 4
python backend/load_balancer.py
```

### Step 3 — Start the React Dashboard

**Option A: Use the batch file**
```
Double-click: start_dashboard.bat
```

**Option B: Manual terminal (from project root)**
```bash
cd dashboard
npm install    # <-- Required for first-time setup
npm run dev
```
Then open: **http://localhost:5173**

### Step 4 — Start the Traffic Generator

**Option A: Use the batch file**
```
Double-click: start_generator.bat
```

**Option B: Manual terminal (from project root)**
```bash
python backend/traffic_generator.py
```

---

## 🔁 Load Balancing Algorithms

| Algorithm | Description |
|---|---|
| **Round Robin** | Cycles through healthy nodes in order. Each node gets an equal share of requests regardless of current load. |
| **Least Connections** | Always routes to the node with the fewest active connections. Better for unequal workloads & traffic spikes. |

Switch between algorithms in real-time using the toggle in the dashboard — no restart needed.

### 🛡️ Resilience & Health Checks
- **Health Polling:** The Load Balancer sweeps all nodes every 800ms to check CPU and active connections.
- **Auto-Failover:** If a node fails 2 consecutive health checks, it is automatically marked `offline` and removed from the routing pool.
- **Self-Healing:** Once a node comes back online and passes a health check, it is instantly restored to the pool.
- **Connection Pooling:** Uses a shared asynchronous HTTP client for high-performance proxying.

---

## 📡 API Endpoints

### Load Balancer (port 8000)

| Method | Endpoint | Description |
|---|---|---|
| GET | `/route` | Routes request to a backend node |
| POST | `/algorithm/round_robin` | Switch to Round Robin |
| POST | `/algorithm/least_connections` | Switch to Least Connections |
| GET | `/status` | Current system status snapshot |
| WS | `/ws/dashboard` | WebSocket for real-time dashboard data |

### Backend Nodes (ports 8001–8003)

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | Returns CPU%, active connections, uptime |
| GET | `/process` | Simulates request processing (50–200ms delay) |

---

## 📊 Dashboard Features

- **Live Requests/sec** — Area chart with 60s rolling window
- **Active Connections** — Line chart per node, updates every 500ms
- **CPU Usage** — Area chart per node (simulated from load)
- **Load Snapshot** — Bar chart of current instantaneous state
- **Radar Chart** — CPU vs connections balance across all nodes
- **Node Cards** — Individual health, CPU meter, connection meter, and served count
- **Algorithm Toggle** — Switch Round Robin ↔ Least Connections in real-time
- **WebSocket Status** — Live connection indicator with auto-reconnect

---

## 🧪 Traffic Generator Profiles

| Phase | Concurrent Requests | Duration |
|---|---|---|
| Normal | 5 | 15 seconds |
| Spike ⚡ | 40 | 10 seconds |

The generator loops: `Normal → Spike → Normal → ...`

Observe the dashboard to see how each algorithm handles the spike differently!

---

## 🛠️ Technology Stack

| Layer | Technology |
|---|---|
| Backend Nodes | Python, FastAPI, Uvicorn |
| Load Balancer | Python, FastAPI, httpx, asyncio |
| Traffic Generator | Python, aiohttp, asyncio |
| Frontend | React 18, Vite, Recharts |
| Charts | Recharts (AreaChart, LineChart, BarChart, RadarChart) |
| WebSocket | FastAPI WebSocket, browser native WebSocket API |
