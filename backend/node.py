"""
Backend Node - Simulates a Data Center Server
Run with: python node.py --port 8001
           python node.py --port 8002
           python node.py --port 8003
"""

import asyncio
import random
import time
import argparse
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import uvicorn

# --- CLI Args ---
parser = argparse.ArgumentParser(description="Backend Node Server")
parser.add_argument("--port", type=int, default=8001, help="Port to listen on")
args, _ = parser.parse_known_args()

NODE_PORT = args.port
NODE_ID = f"Node-{NODE_PORT}"

app = FastAPI(title=f"Data Center {NODE_ID}")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- State ---
active_connections: int = 0
total_requests_served: int = 0
start_time: float = time.time()


@app.get("/health")
async def health():
    """Returns real-time health metrics of this node."""
    uptime = time.time() - start_time
    # Simulate CPU usage based on active connections (baseline 5-10%, max ~95%)
    cpu_usage = min(5.0 + (active_connections * random.uniform(4.5, 6.5)), 95.0)
    return {
        "node_id": NODE_ID,
        "port": NODE_PORT,
        "status": "healthy",
        "active_connections": active_connections,
        "cpu_usage": round(cpu_usage, 2),
        "total_requests_served": total_requests_served,
        "uptime_seconds": round(uptime, 2),
    }


@app.get("/process")
async def process_request():
    """Simulates processing a client request with a random response time."""
    global active_connections, total_requests_served

    active_connections += 1
    total_requests_served += 1

    # Simulate work: random delay between 50ms and 200ms
    delay = random.uniform(0.05, 0.20)
    await asyncio.sleep(delay)

    active_connections -= 1

    return {
        "node_id": NODE_ID,
        "port": NODE_PORT,
        "response_time_ms": round(delay * 1000, 2),
        "message": f"Request processed successfully by {NODE_ID}",
    }


@app.get("/")
async def root():
    return {"node_id": NODE_ID, "status": "running", "port": NODE_PORT}


if __name__ == "__main__":
    print(f"🚀 Starting {NODE_ID} on port {NODE_PORT}")
    uvicorn.run(app, host="0.0.0.0", port=NODE_PORT, log_level="warning")
