"""LLM provider wrapper.

Google Gemini is the provider. If no API key is configured (or LLM_MODE=offline),
`get_chat_model()` returns None and the agent nodes use their documented
deterministic fallbacks.
"""
import logging
from collections.abc import Iterator
from functools import lru_cache
from typing import Any, TypeVar

from pydantic import BaseModel

from app.core.config import settings

logger = logging.getLogger("nexus.llm")

T = TypeVar("T", bound=BaseModel)


class LLMUnavailableError(RuntimeError):
    pass


@lru_cache(maxsize=1)
def _build_model():
    if not settings.llm_enabled:
        return None
    try:
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(
            model=settings.gemini_model,
            google_api_key=settings.gemini_api_key,
            timeout=90,
            max_retries=1,
        )
    except Exception as exc:  # pragma: no cover - configuration error
        logger.error("Could not initialize Gemini model: %s", exc)
        return None


def get_chat_model():
    return _build_model()


def llm_enabled() -> bool:
    return _build_model() is not None


def _content_text(content: Any) -> str:
    if isinstance(content, list):
        return "".join(part.get("text", "") if isinstance(part, dict) else str(part) for part in content)
    return str(content or "")


def structured_call(schema: type[T], system: str, user: str) -> T:
    model = get_chat_model()
    if model is None:
        raise LLMUnavailableError("No LLM configured")
    return model.with_structured_output(schema).invoke([("system", system), ("human", user)])


def text_call(system: str, user: str) -> str:
    model = get_chat_model()
    if model is None:
        raise LLMUnavailableError("No LLM configured")
    return _content_text(model.invoke([("system", system), ("human", user)]).content)


def stream_text(system: str, user: str) -> Iterator[str]:
    model = get_chat_model()
    if model is None:
        raise LLMUnavailableError("No LLM configured")
    for chunk in model.stream([("system", system), ("human", user)]):
        text = _content_text(chunk.content)
        if text:
            yield text
