"""
Load Balancer - Central FastAPI Application  (v3 — Dijkstra Edition)
Runs on port 8000.
Supports: Round Robin, Least Connections & Dijkstra (Shortest Path) algorithms.

Network Topology:
  LB ──► V1 ──► Node-8001, Node-8002
  LB ──► V2 ──► Node-8003, Node-8004
  LB ──► V3 ──► Node-8005

WebSocket endpoint: /ws/dashboard
"""

import asyncio
import heapq
import logging
import time
import httpx
from collections import deque
from contextlib import asynccontextmanager
from typing import Literal
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import uvicorn
import json

# ── Logging ────────────────────────────────────────────────────────────────────
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
log = logging.getLogger("load-balancer")

# ── Configuration ──────────────────────────────────────────────────────────────
BACKEND_NODES = [
    {"id": "Node-8001", "url": "http://localhost:8001", "port": 8001},
    {"id": "Node-8002", "url": "http://localhost:8002", "port": 8002},
    {"id": "Node-8003", "url": "http://localhost:8003", "port": 8003},
    {"id": "Node-8004", "url": "http://localhost:8004", "port": 8004},
    {"id": "Node-8005", "url": "http://localhost:8005", "port": 8005},
]

# ── Network Topology (for Dijkstra) ────────────────────────────────────────────
# Virtual Routers: V1 serves 8001/8002, V2 serves 8003/8004, V3 serves 8005
# Base link costs represent latency in milliseconds
TOPOLOGY: dict[str, dict[str, float]] = {
    "LB":        {"V1": 5.0,  "V2": 5.0,  "V3": 8.0},
    "V1":        {"LB": 5.0,  "Node-8001": 10.0, "Node-8002": 15.0},
    "V2":        {"LB": 5.0,  "Node-8003": 10.0, "Node-8004": 12.0},
    "V3":        {"LB": 8.0,  "Node-8005": 10.0},
    "Node-8001": {"V1": 10.0},
    "Node-8002": {"V1": 15.0},
    "Node-8003": {"V2": 10.0},
    "Node-8004": {"V2": 12.0},
    "Node-8005": {"V3": 10.0},
}

# Static topology descriptor sent to the dashboard
STATIC_TOPOLOGY = {
    "nodes": ["LB", "V1", "V2", "V3",
              "Node-8001", "Node-8002", "Node-8003", "Node-8004", "Node-8005"],
    "virtual_routers": ["V1", "V2", "V3"],
    "edges": [
        {"from": "LB",  "to": "V1",        "cost": 5},
        {"from": "LB",  "to": "V2",        "cost": 5},
        {"from": "LB",  "to": "V3",        "cost": 8},
        {"from": "V1",  "to": "Node-8001", "cost": 10},
        {"from": "V1",  "to": "Node-8002", "cost": 15},
        {"from": "V2",  "to": "Node-8003", "cost": 10},
        {"from": "V2",  "to": "Node-8004", "cost": 12},
        {"from": "V3",  "to": "Node-8005", "cost": 10},
    ],
}

HEALTH_POLL_INTERVAL  = 0.8
BROADCAST_INTERVAL    = 0.5
HEALTH_TIMEOUT        = httpx.Timeout(connect=1.0, read=2.0, write=1.0, pool=1.0)
PROXY_TIMEOUT         = httpx.Timeout(connect=1.0, read=3.0, write=2.0, pool=1.0)
FAILURE_THRESHOLD     = 2
POOL_LIMITS           = httpx.Limits(max_connections=50, max_keepalive_connections=15)

# ── Shared State ───────────────────────────────────────────────────────────────
class LoadBalancerState:
    def __init__(self):
        self.algorithm: Literal["round_robin", "least_connections", "dijkstra"] = "round_robin"
        self.rr_index: int = 0
        self.node_health: dict = {n["id"]: self._default_health(n) for n in BACKEND_NODES}
        self._failure_counts: dict = {n["id"]: 0 for n in BACKEND_NODES}
        self.request_timestamps: deque = deque(maxlen=500)
        self.total_requests: int = 0
        self.total_errors: int = 0
        self.ws_clients: list[WebSocket] = []
        # Dijkstra state
        self.last_dijkstra_path: list[str] = []
        self.last_dijkstra_costs: dict[str, float] = {}

    @staticmethod
    def _default_health(node: dict) -> dict:
        return {
            "node_id": node["id"],
            "port": node["port"],
            "url": node["url"],
            "status": "unknown",
            "active_connections": 0,
            "cpu_usage": 0.0,
            "total_requests_served": 0,
            "uptime_seconds": 0,
        }

    def mark_healthy(self, node_id: str, data: dict):
        self._failure_counts[node_id] = 0
        self.node_health[node_id].update(data)
        self.node_health[node_id]["status"] = "healthy"

    def mark_failure(self, node_id: str, reason: str = "offline"):
        self._failure_counts[node_id] = self._failure_counts.get(node_id, 0) + 1
        if self._failure_counts[node_id] >= FAILURE_THRESHOLD:
            prev = self.node_health[node_id]["status"]
            self.node_health[node_id]["status"] = "offline"
            if prev != "offline":
                log.warning("⚠️  %s marked OFFLINE (%s)", node_id, reason)

    def healthy_nodes(self) -> list[dict]:
        return [n for n in BACKEND_NODES if self.node_health[n["id"]]["status"] == "healthy"]


state = LoadBalancerState()

# ── Shared HTTP client ─────────────────────────────────────────────────────────
_http_client: httpx.AsyncClient | None = None

def get_client() -> httpx.AsyncClient:
    if _http_client is None:
        raise RuntimeError("HTTP client not initialised")
    return _http_client

# ── Dijkstra's Algorithm ───────────────────────────────────────────────────────
def dijkstra_select_node() -> tuple[dict | None, list[str], dict[str, float]]:
    """
    Run Dijkstra's shortest-path from 'LB' to every healthy backend node.
    Dynamic edge cost = base_latency + (cpu_usage / 10) for node-facing edges.
    This penalises high-CPU nodes, effectively load-balancing by both
    network distance AND server congestion.

    Returns:
        best_node  – the backend node dict with the lowest total path cost
        path       – ordered list of hops ['LB', 'Vx', 'Node-8xxx']
        costs      – {node_id: total_cost} for all healthy nodes
    """
    pool = state.healthy_nodes()
    if not pool:
        return None, [], {}

    healthy_ids = {n["id"] for n in pool}

    # Build weighted graph — skip offline node edges
    graph: dict[str, dict[str, float]] = {}
    for src, neighbors in TOPOLOGY.items():
        graph[src] = {}
        for dst, base_cost in neighbors.items():
            if dst.startswith("Node-"):
                if dst not in healthy_ids:
                    continue           # prune offline nodes from graph
                cpu = state.node_health.get(dst, {}).get("cpu_usage", 0.0)
                graph[src][dst] = base_cost + (cpu / 10.0)
            else:
                graph[src][dst] = base_cost

    # Classic Dijkstra with a min-heap priority queue
    dist: dict[str, float] = {node: float("inf") for node in graph}
    dist["LB"] = 0.0
    prev: dict[str, str | None] = {node: None for node in graph}
    pq: list[tuple[float, str]] = [(0.0, "LB")]

    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]:
            continue
        for v, w in graph.get(u, {}).items():
            alt = dist[u] + w
            if alt < dist.get(v, float("inf")):
                dist[v] = alt
                prev[v] = u
                heapq.heappush(pq, (alt, v))

    # Costs only for reachable healthy nodes
    node_costs = {nid: dist.get(nid, float("inf")) for nid in healthy_ids}
    reachable  = {k: v for k, v in node_costs.items() if v < float("inf")}
    if not reachable:
        # Fallback to least connections if topology unreachable
        return min(pool, key=lambda n: state.node_health[n["id"]]["active_connections"]), [], {}

    best_id   = min(reachable, key=reachable.get)
    best_node = next(n for n in pool if n["id"] == best_id)

    # Reconstruct hop path
    path: list[str] = []
    cur: str | None = best_id
    while cur is not None:
        path.append(cur)
        cur = prev.get(cur)
    path.reverse()

    log.info("🔀 Dijkstra → %s | cost=%.1fms | path=%s", best_id, reachable[best_id], path)
    return best_node, path, {k: round(v, 2) for k, v in node_costs.items()}

# ── Load Balancing Node Selection ──────────────────────────────────────────────
def select_node() -> dict | None:
    pool = state.healthy_nodes()
    if not pool:
        return None

    if state.algorithm == "round_robin":
        node = pool[state.rr_index % len(pool)]
        state.rr_index = (state.rr_index + 1) % len(pool)
        return node

    if state.algorithm == "dijkstra":
        node, path, costs = dijkstra_select_node()
        state.last_dijkstra_path  = path
        state.last_dijkstra_costs = costs
        return node

    # Least Connections
    return min(pool, key=lambda n: state.node_health[n["id"]]["active_connections"])

# ── Resilient background task wrapper ─────────────────────────────────────────
async def resilient_task(coro_fn, name: str):
    """Restart a background coroutine if it raises an unexpected exception."""
    while True:
        try:
            await coro_fn()
        except asyncio.CancelledError:
            raise
        except Exception as e:
            log.error("Background task '%s' crashed: %s — restarting in 2s", name, e)
            await asyncio.sleep(2)

# ── Health Poller ──────────────────────────────────────────────────────────────
async def _poll_loop():
    while True:
        tasks = [_fetch_health(node) for node in BACKEND_NODES]
        await asyncio.gather(*tasks, return_exceptions=True)
        await asyncio.sleep(HEALTH_POLL_INTERVAL)


async def _fetch_health(node: dict):
    node_id = node["id"]
    try:
        r = await get_client().get(f"{node['url']}/health", timeout=HEALTH_TIMEOUT)
        if r.status_code == 200:
            data = r.json()
            data["url"]    = node["url"]
            data["status"] = "healthy"
            state.mark_healthy(node_id, data)
        else:
            state.mark_failure(node_id, f"HTTP {r.status_code}")
    except httpx.ConnectError:
        state.mark_failure(node_id, "connection refused")
    except httpx.TimeoutException:
        state.mark_failure(node_id, "health check timed out")
    except Exception as e:
        state.mark_failure(node_id, str(e))

# ── WebSocket Broadcaster ──────────────────────────────────────────────────────
async def _broadcast_loop():
    while True:
        await asyncio.sleep(BROADCAST_INTERVAL)
        if not state.ws_clients:
            continue

        now    = time.time()
        recent = [t for t in state.request_timestamps if now - t <= 1.0]

        payload = json.dumps({
            "timestamp":           now,
            "algorithm":           state.algorithm,
            "requests_per_second": len(recent),
            "total_requests":      state.total_requests,
            "total_errors":        state.total_errors,
            "nodes":               list(state.node_health.values()),
            "dijkstra_path":       state.last_dijkstra_path,
            "dijkstra_costs":      state.last_dijkstra_costs,
            "topology":            STATIC_TOPOLOGY,
        })

        dead: list[WebSocket] = []
        for ws in list(state.ws_clients):
            try:
                await asyncio.wait_for(ws.send_text(payload), timeout=2.0)
            except Exception:
                dead.append(ws)

        for ws in dead:
            try:
                state.ws_clients.remove(ws)
            except ValueError:
                pass

# ── Lifespan ───────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    global _http_client
    _http_client = httpx.AsyncClient(limits=POOL_LIMITS, http2=False)
    log.info("✅ Load Balancer (v3 Dijkstra) started on http://localhost:8000")

    tasks = [
        asyncio.create_task(resilient_task(_poll_loop,      "health-poller")),
        asyncio.create_task(resilient_task(_broadcast_loop, "ws-broadcaster")),
    ]
    try:
        yield
    finally:
        for t in tasks:
            t.cancel()
        await _http_client.aclose()

# ── App Setup ──────────────────────────────────────────────────────────────────
app = FastAPI(title="Traffic Load Balancer v3 — Dijkstra Edition", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── API Endpoints ──────────────────────────────────────────────────────────────
@app.get("/")
async def root():
    return {
        "service":        "Traffic Load Balancer v3",
        "algorithm":      state.algorithm,
        "nodes_total":    len(BACKEND_NODES),
        "nodes_healthy":  len(state.healthy_nodes()),
        "total_requests": state.total_requests,
    }


@app.get("/route")
async def route_request():
    """Forward the request to the best available backend node."""
    node = select_node()
    if not node:
        state.total_errors += 1
        raise HTTPException(503, detail="No healthy backend nodes available")

    state.total_requests += 1
    state.request_timestamps.append(time.time())

    try:
        r = await get_client().get(f"{node['url']}/process", timeout=PROXY_TIMEOUT)
        r.raise_for_status()
        data = r.json()
        data["routed_to"]      = node["id"]
        data["algorithm_used"] = state.algorithm
        if state.algorithm == "dijkstra":
            data["dijkstra_path"]  = state.last_dijkstra_path
            data["dijkstra_cost"]  = state.last_dijkstra_costs.get(node["id"])
        return JSONResponse(content=data, status_code=r.status_code)

    except httpx.ConnectError as e:
        state.total_errors += 1
        state.mark_failure(node["id"], "proxy connect error")
        raise HTTPException(502, detail=f"Node unreachable: {e}")

    except httpx.TimeoutException:
        state.total_errors += 1
        state.mark_failure(node["id"], "proxy timeout")
        raise HTTPException(504, detail=f"Node {node['id']} timed out")

    except httpx.HTTPStatusError as e:
        state.total_errors += 1
        raise HTTPException(e.response.status_code, detail=f"Node error: {e.response.text[:200]}")

    except Exception as e:
        state.total_errors += 1
        raise HTTPException(500, detail=f"Unexpected proxy error: {e}")


@app.post("/algorithm/{algo}")
async def set_algorithm(algo: str):
    if algo not in ("round_robin", "least_connections", "dijkstra"):
        raise HTTPException(400, detail="Use 'round_robin', 'least_connections', or 'dijkstra'")
    state.algorithm = algo
    state.rr_index  = 0
    # Reset Dijkstra state on algorithm change
    state.last_dijkstra_path  = []
    state.last_dijkstra_costs = {}
    log.info("🔄 Algorithm switched to: %s", algo)
    return {"algorithm": state.algorithm, "message": f"Switched to {algo}"}


@app.get("/status")
async def get_status():
    now    = time.time()
    recent = [t for t in state.request_timestamps if now - t <= 1.0]
    return {
        "algorithm":           state.algorithm,
        "requests_per_second": len(recent),
        "total_requests":      state.total_requests,
        "total_errors":        state.total_errors,
        "nodes":               list(state.node_health.values()),
        "dijkstra_path":       state.last_dijkstra_path,
        "dijkstra_costs":      state.last_dijkstra_costs,
        "topology":            STATIC_TOPOLOGY,
    }


@app.websocket("/ws/dashboard")
async def websocket_dashboard(websocket: WebSocket):
    """Real-time dashboard feed with ping/pong keepalive."""
    await websocket.accept()
    state.ws_clients.append(websocket)
    log.info("📡 WS client connected — total: %d", len(state.ws_clients))
    try:
        while True:
            await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
    except (WebSocketDisconnect, asyncio.TimeoutError, Exception):
        pass
    finally:
        try:
            state.ws_clients.remove(websocket)
        except ValueError:
            pass
        log.info("📡 WS client disconnected — remaining: %d", len(state.ws_clients))


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="info")
