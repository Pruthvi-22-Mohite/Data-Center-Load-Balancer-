"""
Traffic Generator - Robust Async Client (v2 — production-like)

Changes from v1:
  - Single shared httpx.AsyncClient with connection pooling (limits=10/20)
  - Per-request timeout (connect=2s, read=5s) via httpx.Timeout
  - Typed exception handling: ConnectError, TimeoutException, HTTPStatusError
    — all caught individually and logged; loop NEVER breaks on error
  - Semaphore-guarded concurrency so spike bursts don't overwhelm the OS
  - Graceful shutdown on KeyboardInterrupt with final stats summary
"""

import asyncio
import time
import random
import logging
import httpx

# ── Logging ──────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("traffic-gen")

# ── Configuration ─────────────────────────────────────────────────────────────
LOAD_BALANCER_URL  = "http://localhost:8000/route"

NORMAL_CONCURRENCY = 5     # workers during steady state
SPIKE_CONCURRENCY  = 40    # workers during traffic spike
NORMAL_DURATION    = 15    # seconds
SPIKE_DURATION     = 10    # seconds

# Timeouts: connect fast, allow the node up to 5 s to respond
REQUEST_TIMEOUT = httpx.Timeout(connect=2.0, read=5.0, write=2.0, pool=2.0)

# Limit total open connections — prevents OS socket exhaustion
POOL_LIMITS = httpx.Limits(max_connections=60, max_keepalive_connections=20)

# ── Stats (thread-safe enough for single-threaded asyncio) ────────────────────
stats = {"sent": 0, "ok": 0, "errors": 0, "phase": "init"}

COLORS = {
    "header": "\033[95m", "blue": "\033[94m", "green": "\033[92m",
    "yellow": "\033[93m", "red": "\033[91m", "end": "\033[0m", "bold": "\033[1m",
}

def clr(text: str, c: str) -> str:
    return f"{COLORS.get(c,'')}{text}{COLORS['end']}"


# ── Core request function ─────────────────────────────────────────────────────
async def send_request(client: httpx.AsyncClient, sem: asyncio.Semaphore) -> None:
    """
    Send a single GET /route.  Every network-level failure is caught and
    counted; the coroutine always returns cleanly so gather() never raises.
    """
    stats["sent"] += 1
    async with sem:                          # honour concurrency ceiling
        try:
            r = await client.get(LOAD_BALANCER_URL, timeout=REQUEST_TIMEOUT)
            r.raise_for_status()             # treat 4xx/5xx as errors
            data = r.json()
            stats["ok"] += 1
            node = data.get("node_id", "?")
            rt   = data.get("response_time_ms", "?")
            algo = data.get("algorithm_used", "?")
            log.info(
                "%s | %sms | algo=%s | sent=%d ok=%d err=%d",
                clr(node, "green"), rt, clr(algo, "blue"),
                stats["sent"], stats["ok"], stats["errors"],
            )

        except httpx.ConnectError as e:
            stats["errors"] += 1
            log.warning(clr(f"[ConnectError] Load balancer unreachable: {e}", "red"))
            await asyncio.sleep(0.5)         # brief back-off before next attempt

        except httpx.TimeoutException as e:
            stats["errors"] += 1
            log.warning(clr(f"[Timeout] Request timed out: {e}", "yellow"))

        except httpx.HTTPStatusError as e:
            stats["errors"] += 1
            log.warning(clr(f"[HTTP {e.response.status_code}] {e.response.text[:120]}", "yellow"))

        except Exception as e:
            # Catch-all: log and continue — the loop must never halt
            stats["errors"] += 1
            log.error(clr(f"[Unexpected] {type(e).__name__}: {e}", "red"))


# ── Wave driver ───────────────────────────────────────────────────────────────
async def traffic_wave(
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    concurrency: int,
    duration: float,
    phase: str,
) -> None:
    """
    Launch `concurrency` concurrent requests every tick for `duration` seconds.
    Uses asyncio.gather with return_exceptions=True so a stray exception in one
    coroutine can never cancel the others.
    """
    stats["phase"] = phase
    end_time = time.monotonic() + duration

    while time.monotonic() < end_time:
        batch = [send_request(client, sem) for _ in range(concurrency)]
        await asyncio.gather(*batch, return_exceptions=True)
        # Micro-sleep: smooths throughput and yields to the event loop
        await asyncio.sleep(random.uniform(0.05, 0.15))


# ── Main loop ─────────────────────────────────────────────────────────────────
async def main() -> None:
    # Build a single, long-lived client with connection pooling
    async with httpx.AsyncClient(limits=POOL_LIMITS, http2=False) as client:
        # Shared semaphore caps simultaneous in-flight requests
        sem = asyncio.Semaphore(SPIKE_CONCURRENCY)

        cycle = 0
        log.info(clr("═" * 60, "header"))
        log.info(clr("  🌐  Traffic Generator v2 — Robust Mode", "bold"))
        log.info(clr(f"  Target: {LOAD_BALANCER_URL}", "blue"))
        log.info(clr("═" * 60, "header"))

        while True:
            cycle += 1

            # ── Normal phase ─────────────────────────────────────────────
            log.info(clr(
                f"\n▶ Cycle {cycle} | NORMAL ({NORMAL_CONCURRENCY} concurrent, {NORMAL_DURATION}s)",
                "green",
            ))
            await traffic_wave(client, sem, NORMAL_CONCURRENCY, NORMAL_DURATION, "normal")

            # ── Spike phase ──────────────────────────────────────────────
            log.info(clr(
                f"\n⚡ Cycle {cycle} | SPIKE ({SPIKE_CONCURRENCY} concurrent, {SPIKE_DURATION}s) ⚡",
                "yellow",
            ))
            await traffic_wave(client, sem, SPIKE_CONCURRENCY, SPIKE_DURATION, "spike")

            # ── Per-cycle summary ────────────────────────────────────────
            err_rate = (stats["errors"] / max(stats["sent"], 1)) * 100
            log.info(
                clr("─" * 60, "header") + "\n"
                f"  📊 Cycle {cycle} | "
                f"Sent={clr(str(stats['sent']),'bold')} | "
                f"OK={clr(str(stats['ok']),'green')} | "
                f"Errors={clr(str(stats['errors']),'red')} | "
                f"ErrRate={clr(f'{err_rate:.1f}%','yellow')}\n"
                + clr("─" * 60, "header")
            )


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print(clr("\n\n🛑 Traffic Generator stopped.", "yellow"))
        print(
            f"   Final → Sent: {stats['sent']} | "
            f"OK: {stats['ok']} | Errors: {stats['errors']}"
        )
