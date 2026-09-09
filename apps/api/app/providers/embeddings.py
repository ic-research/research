from functools import lru_cache

from langchain_core.embeddings import Embeddings

from app.providers.runtime import get_provider_runtime


@lru_cache
def get_embeddings() -> Embeddings:
    """The only place an embeddings-vendor SDK is chosen (constitution Principle III).

    Both the ingestion pipeline (app/ingestion/embed.py) and the explainer agent's
    retrieve node call this factory, never a vendor SDK directly. Values come from
    Settings UI overrides merged with .env.
    """
    settings = get_provider_runtime()

    if settings.embedding_provider == "voyage":
        from langchain_voyageai import VoyageAIEmbeddings

        return VoyageAIEmbeddings(
            model=settings.embedding_model_name,
            voyage_api_key=settings.voyage_api_key,
        )

    if settings.embedding_provider == "openai":
        from langchain_openai import OpenAIEmbeddings

        return OpenAIEmbeddings(
            model=settings.embedding_model_name,
            api_key=settings.openai_api_key,
        )

    raise ValueError(f"Unsupported EMBEDDING_PROVIDER: {settings.embedding_provider!r}")
