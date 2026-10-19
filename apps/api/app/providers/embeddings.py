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

    if settings.embedding_provider == "bedrock":
        return bedrock_embeddings(
            settings.embedding_model_name, settings.bedrock_api_key, settings.bedrock_region
        )

    if settings.embedding_provider == "openai":
        from langchain_openai import OpenAIEmbeddings

        return OpenAIEmbeddings(
            model=settings.embedding_model_name,
            api_key=settings.openai_api_key,
        )

    raise ValueError(f"Unsupported EMBEDDING_PROVIDER: {settings.embedding_provider!r}")


def bedrock_embeddings(model: str, api_key: str | None, region: str | None) -> Embeddings:
    """A Bedrock embedding model (Titan, Cohere), called with a Bedrock API key
    (specs/013-bedrock-models). BedrockEmbeddings has no key field of its own,
    so it gets a client built with one."""
    from botocore.config import Config
    from langchain_aws import BedrockEmbeddings
    from langchain_aws.utils import create_aws_client
    from pydantic import SecretStr

    from app.providers.bedrock_catalog import model_maker

    if not api_key or not region:
        raise ValueError("Bedrock needs an API key and a region. Add them in Settings.")
    client = create_aws_client(
        service_name="bedrock-runtime",
        region_name=region,
        api_key=SecretStr(api_key),
        config=Config(retries={"mode": "adaptive", "total_max_attempts": 4}),
    )
    return BedrockEmbeddings(model_id=model, provider=model_maker(model), client=client)
