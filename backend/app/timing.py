"""Per-request timing of outbound calls (Supabase, TMDB).

Wrap a request in `track()`; every network call made while it runs (including from
worker threads started with `bind`) is counted, and `summary()` gives a one-line
report such as "supabase 6 calls 0.41s (slowest 0.12s) · tmdb 14 calls 2.10s".
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, TypeVar

T = TypeVar("T")


class Collector:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.started = time.perf_counter()
        # service → [calls, total seconds, slowest seconds, slowest label]
        self.stats: dict[str, list[Any]] = {}
        self.steps: list[tuple[str, float]] = []

    def record(self, service: str, label: str, seconds: float) -> None:
        with self._lock:
            s = self.stats.setdefault(service, [0, 0.0, 0.0, ""])
            s[0] += 1
            s[1] += seconds
            if seconds > s[2]:
                s[2], s[3] = seconds, label

    @contextmanager
    def step(self, name: str) -> Iterator[None]:
        start = time.perf_counter()
        try:
            yield
        finally:
            self.steps.append((name, time.perf_counter() - start))

    def summary(self) -> str:
        total = time.perf_counter() - self.started
        parts = [f"total {total:.2f}s"]
        for service, (calls, secs, slowest, label) in sorted(self.stats.items()):
            parts.append(f"{service} {calls} calls, {secs:.2f}s summed over threads (slowest {slowest:.2f}s: {label})")
        if self.steps:
            parts.append("steps " + ", ".join(f"{n} {s:.2f}s" for n, s in self.steps))
        return " · ".join(parts)


_current: ContextVar[Collector | None] = ContextVar("timing_collector", default=None)


@contextmanager
def track() -> Iterator[Collector]:
    collector = Collector()
    token = _current.set(collector)
    try:
        yield collector
    finally:
        _current.reset(token)


@contextmanager
def step(name: str) -> Iterator[None]:
    collector = _current.get()
    if collector is None:
        yield
        return
    with collector.step(name):
        yield


def record(service: str, label: str, seconds: float) -> None:
    collector = _current.get()
    if collector is not None:
        collector.record(service, label, seconds)


def bind(fn: Callable[..., T]) -> Callable[..., T]:
    """Carries the current collector into a worker thread (thread pools don't copy
    context variables on their own)."""
    collector = _current.get()

    def run(*args: Any, **kwargs: Any) -> T:
        token = _current.set(collector)
        try:
            return fn(*args, **kwargs)
        finally:
            _current.reset(token)

    return run
