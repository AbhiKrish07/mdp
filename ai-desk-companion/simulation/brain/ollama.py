"""Client for a local Ollama server. Only loopback addresses are accepted, so prompts never leave the computer."""
from __future__ import annotations
import json
import os
from urllib.parse import urlparse

import httpx

DEFAULT_URL = "http://127.0.0.1:11434"


class LocalModelError(RuntimeError):
    pass


def base_url() -> str:
    url = os.getenv("OLLAMA_URL", DEFAULT_URL).rstrip("/")
    if urlparse(url).hostname not in ("127.0.0.1", "localhost", "::1"):
        raise LocalModelError("OLLAMA_URL must point to this computer")
    return url


async def models() -> list[str]:
    try:
        async with httpx.AsyncClient(timeout=2, trust_env=False) as c:
            r = await c.get(f"{base_url()}/api/tags")
            r.raise_for_status()
            # `:cloud` tags run remotely, so they are excluded.
            return [m["name"] for m in r.json()["models"] if "cloud" not in m["name"] and not m.get("remote_host")]
    except (httpx.HTTPError, KeyError, json.JSONDecodeError, LocalModelError):
        return []


async def chat(model: str, messages: list[dict], on_text=None) -> tuple[str, int | None]:
    """Stream a reply; returns (text, tokens generated)."""
    parts, tokens = [], None
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=3), trust_env=False) as c:
            async with c.stream("POST", f"{base_url()}/api/chat", json={"model": model, "messages": messages, "stream": True}) as r:
                r.raise_for_status()
                async for line in r.aiter_lines():
                    if not line:
                        continue
                    data = json.loads(line)
                    if data.get("error"):
                        raise LocalModelError(data["error"])
                    piece = data.get("message", {}).get("content", "")
                    if piece:
                        parts.append(piece)
                        if on_text:
                            on_text(piece)
                    if data.get("done"):
                        tokens = data.get("eval_count")
    except (httpx.HTTPError, json.JSONDecodeError) as exc:
        raise LocalModelError(f"local model unavailable ({type(exc).__name__})") from exc
    return "".join(parts).strip(), tokens
