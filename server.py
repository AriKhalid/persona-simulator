"""Persona Simulator — Visual Mode web server.

Serves a small web app where 100 AI personas stand in a "room" and react to
your idea live. Each persona's verdict streams in over Server-Sent Events, so
the figures light up one by one. Click a figure to see its full profile and the
reasoning behind its verdict.

Run:
    uvicorn server:app --host 127.0.0.1 --port 8600
or:
    python server.py
"""

import asyncio
import json
import os
import time

from anthropic import AsyncAnthropic
from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

# Reuse the exact persona logic from the CLI so both stay in sync.
from run import ask_persona, load_personas, SETS, MODEL, MAX_CONCURRENT

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")

app = FastAPI(title="Persona Simulator — Visual Mode")


def resolve_set(name: str) -> str:
    return name if name in SETS else "consumers"


def sse(event: str, data: dict) -> str:
    """Format a single Server-Sent Event frame."""
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.get("/api/personas")
async def get_personas(n: int = 100, set: str = "consumers"):
    """Return the panel roster (without verdicts) so the room can be rendered."""
    personas = load_personas(resolve_set(set))[:n]
    # Strip nothing — the frontend wants the full profile for the detail drawer.
    return JSONResponse(personas)


@app.get("/api/simulate")
async def simulate(request: Request, idea: str, n: int = 100, set: str = "consumers"):
    """Stream each persona's verdict as it arrives (Server-Sent Events)."""
    mode = resolve_set(set)
    personas = load_personas(mode)[:n]

    async def event_stream():
        if not os.environ.get("ANTHROPIC_API_KEY"):
            yield sse("error", {"message": "ANTHROPIC_API_KEY not set on the server."})
            return

        client = AsyncAnthropic(max_retries=5)
        sem = asyncio.Semaphore(MAX_CONCURRENT)
        queue: asyncio.Queue = asyncio.Queue()
        start = time.monotonic()

        async def worker(persona: dict):
            result = await ask_persona(client, sem, persona, idea, mode)
            await queue.put((persona, result))

        tasks = [asyncio.create_task(worker(p)) for p in personas]

        yield sse("start", {"total": len(personas), "model": MODEL})

        counts = {"buy": 0, "ignore": 0, "skeptical": 0}
        completed = 0
        try:
            while completed < len(personas):
                # If the client disconnected, stop burning API calls.
                if await request.is_disconnected():
                    for t in tasks:
                        t.cancel()
                    return
                try:
                    persona, result = await asyncio.wait_for(queue.get(), timeout=1.0)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"  # comment frame; keeps the connection warm
                    continue

                completed += 1
                if result is None:
                    yield sse("failed", {"id": persona["id"]})
                else:
                    counts[result["decision"]] += 1
                    yield sse("result", {
                        "id": persona["id"],
                        "decision": result["decision"],
                        "reason": result["reason"],
                        "done": completed,
                        "counts": counts,
                    })
        finally:
            for t in tasks:
                t.cancel()

        yield sse("done", {
            "elapsed": round(time.monotonic() - start, 1),
            "counts": counts,
            "answered": sum(counts.values()),
            "total": len(personas),
        })

    headers = {
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",  # disable nginx proxy buffering for SSE
    }
    return StreamingResponse(event_stream(), media_type="text/event-stream", headers=headers)


# Static frontend (index.html, style.css, app.js). Mounted last so /api/* wins.
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8600)
