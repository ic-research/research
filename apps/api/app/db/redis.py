from arq import create_pool
from arq.connections import ArqRedis, RedisSettings

from app.config import get_settings


def get_redis_settings() -> RedisSettings:
    return RedisSettings.from_dsn(get_settings().redis_url)


async def get_arq_pool() -> ArqRedis:
    """Connection used by API routes to enqueue jobs (e.g. ingestion, app/ingestion/job.py)."""
    return await create_pool(get_redis_settings())
