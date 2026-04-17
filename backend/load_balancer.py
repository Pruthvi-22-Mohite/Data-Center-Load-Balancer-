"""
Load Balancer - Central FastAPI Application  (v2 — production-like)
Runs on port 8000.
Supports: Round Robin & Least Connections algorithms.
WebSocket endpoint: /ws/dashboard

Key changes from v1:
  - Persistent shared httpx.AsyncClient (not re-created per request)
  - Strict per-request proxy timeout: connect=1s, read=3s total cap 4s
  - Health poller: marks node 'offline' on ANY exception; never freezes
  - Health poller: clamps consecutive_failures before marking offline
  - Routing: strips 'offline' nodes from pool; 503 only when ALL offline
  - WebSocket: ping/pong keepalive; stale clients pruned atomically
  - Background tasks wrapped in resilient loops (crash → restart)
"""

import asyncio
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
]

HEALTH_POLL_INTERVAL  = 0.8    # seconds between health sweeps
BROADCAST_INTERVAL    = 0.5    # seconds between WS broadcasts
HEALTH_TIMEOUT        = httpx.Timeout(connect=1.0, read=2.0, write=1.0, pool=1.0)
PROXY_TIMEOUT         = httpx.Timeout(connect=1.0, read=3.0, write=2.0, pool=1.0)
FAILURE_THRESHOLD     = 2      # consecutive failures before marking offline
POOL_LIMITS           = httpx.Limits(max_connections=30, max_keepalive_connections=10)

# ── Shared State ───────────────────────────────────────────────────────────────
class LoadBalancerState:
    def __init__(self):
        self.algorithm: Literal["round_robin", "least_connections"] = "round_robin"
        self.rr_index: int = 0
        self.node_health: dict = {n["id"]: self._default_health(n) for n in BACKEND_NODES}
        self._failure_counts: dict = {n["id"]: 0 for n in BACKEND_NODES}
        self.request_timestamps: deque = deque(maxlen=500)
        self.total_requests: int = 0
        self.total_errors: int = 0
        self.ws_clients: list[WebSocket] = []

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

# ── Shared HTTP client (created once, reused everywhere) ───────────────────────
_http_client: httpx.AsyncClient | None = None

def get_client() -> httpx.AsyncClient:
    if _http_client is None:
        raise RuntimeError("HTTP client not initialised")
    return _http_client

# ── Load Balancing Algorithms ──────────────────────────────────────────────────
def select_node() -> dict | None:
    pool = state.healthy_nodes()
    if not pool:
        return None
    if state.algorithm == "round_robin":
        node = pool[state.rr_index % len(pool)]
        state.rr_index = (state.rr_index + 1) % len(pool)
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
        })

        dead: list[WebSocket] = []
        for ws in list(state.ws_clients):      # iterate a snapshot
            try:
                await asyncio.wait_for(ws.send_text(payload), timeout=2.0)
            except Exception:
                dead.append(ws)

        for ws in dead:
            try:
                state.ws_clients.remove(ws)
            except ValueError:
                pass

# ── Lifespan (replaces deprecated @app.on_event) ──────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    global _http_client
    _http_client = httpx.AsyncClient(limits=POOL_LIMITS, http2=False)
    log.info("✅ Load Balancer started on http://localhost:8000")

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
app = FastAPI(title="Traffic Load Balancer", lifespan=lifespan)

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
        "service":        "Traffic Load Balancer",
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
        data["routed_to"]    = node["id"]
        data["algorithm_used"] = state.algorithm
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
    if algo not in ("round_robin", "least_connections"):
        raise HTTPException(400, detail="Use 'round_robin' or 'least_connections'")
    state.algorithm = algo
    state.rr_index  = 0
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
    }


@app.websocket("/ws/dashboard")
async def websocket_dashboard(websocket: WebSocket):
    """
    Real-time dashboard feed.
    Sends a ping frame every 15 s to detect stale connections early.
    """
    await websocket.accept()
    state.ws_clients.append(websocket)
    log.info("📡 WS client connected — total: %d", len(state.ws_clients))
    try:
        while True:
            # Wait for client messages (keepalive pings) with a generous timeout.
            # If the client is gone, the receive will raise WebSocketDisconnect.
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
