import hashlib
import os
import threading
import time
from typing import Any

import requests


_MODEL_LIST_URL = "https://api.groq.com/openai/v1/models"
_MODEL_LIST_TIMEOUT = (6, 20)
_MODEL_CACHE_TTL_SECONDS = 600
_NON_CHAT_MODEL_MARKERS = (
    "whisper",
    "embed",
    "guard",
    "moderation",
    "tts",
    "speech",
    "orpheus",
    "playai",
    "vision",
    "compound-beta",
)
_MODEL_CACHE: dict[str, tuple[float, tuple[str, ...]]] = {}
_MODEL_CACHE_LOCK = threading.RLock()


def _cache_key(api_key: str) -> str:
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()


def _ordered_chat_models(models: tuple[str, ...]) -> list[str]:
    configured_model = os.getenv("GROQ_MODEL", "").strip()
    preferred_models = (
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "llama-3.3-70b-versatile",
        "llama-3.1-8b-instant",
    )
    families = ("llama", "qwen", "mixtral", "gemma")

    def preference(model: str) -> tuple[int, int]:
        if configured_model and model == configured_model:
            return (0, 0)
        if model in preferred_models:
            return (1, preferred_models.index(model))
        model_lower = model.casefold()
        for index, family in enumerate(families):
            if family in model_lower:
                return (2, index)
        return (3, 0)

    return sorted(models, key=preference)


def get_active_groq_models(api_key: str) -> list[str]:
    key = api_key.strip()
    if not key:
        raise ValueError("A Groq API key is required to list active models.")

    cache_key = _cache_key(key)
    now = time.monotonic()
    with _MODEL_CACHE_LOCK:
        cached = _MODEL_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return _ordered_chat_models(cached[1])

    response = requests.get(
        _MODEL_LIST_URL,
        headers={"Authorization": f"Bearer {key}"},
        timeout=_MODEL_LIST_TIMEOUT,
    )
    response.raise_for_status()
    payload: Any = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise TypeError("Groq returned an invalid model catalog.")

    models: list[str] = []
    seen: set[str] = set()
    for item in payload["data"]:
        if not isinstance(item, dict):
            continue
        model = item.get("id")
        if not isinstance(model, str) or not model or item.get("active") is False:
            continue
        if any(marker in model.casefold() for marker in _NON_CHAT_MODEL_MARKERS):
            continue
        if model not in seen:
            models.append(model)
            seen.add(model)

    with _MODEL_CACHE_LOCK:
        _MODEL_CACHE[cache_key] = (
            time.monotonic() + _MODEL_CACHE_TTL_SECONDS,
            tuple(models),
        )
    return _ordered_chat_models(tuple(models))


def invalidate_active_groq_models(api_key: str) -> None:
    with _MODEL_CACHE_LOCK:
        _MODEL_CACHE.pop(_cache_key(api_key.strip()), None)


def clear_active_groq_models_cache() -> None:
    with _MODEL_CACHE_LOCK:
        _MODEL_CACHE.clear()
