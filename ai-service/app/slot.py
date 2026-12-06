"""One generation at a time on the local model (IA-04, D-61).

On a CPU-only host Ollama runs one generation at a time and queues the others: a SOAP draft
and a record summary asked together made the second one wait for the first inside its own
deadline, then end as `ai_timeout`. The service now holds a single slot for every Ollama
generation (retry included); a request that finds it taken gets `ai_busy` at once and never
reaches Ollama. The service runs one uvicorn worker, so this slot covers every request.
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from app.errors import ServiceError

logger = logging.getLogger("medicab_ai.slot")


class GenerationSlot:
    def __init__(self) -> None:
        self._busy = False

    @property
    def busy(self) -> bool:
        return self._busy

    @asynccontextmanager
    async def hold(self, path: str) -> AsyncIterator[None]:
        """Run the block alone, or raise `ai_busy` (503) without waiting. Freed on any exit,
        cancellation included (Django gone away, deadline reached)."""
        if self._busy:
            logger.info("generation_busy", extra={"path": path, "result": "busy"})
            raise ServiceError(503, "ai_busy")
        self._busy = True
        try:
            yield
        finally:
            self._busy = False
