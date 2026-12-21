"""Composition root: swappable clients, single-request orchestration, no global DB state."""
from rewrite.config import Settings
from rewrite.core.session import Session
from rewrite.tools.clients import KnowledgeClient, OpenAIClient, ToolClient, Transport


def create_session(settings=None, transport=None):
    settings = settings or Settings.from_env()
    transport = transport or Transport()
    return Session(settings, KnowledgeClient(settings, transport), ToolClient(settings, transport),
                   OpenAIClient(settings, transport))
