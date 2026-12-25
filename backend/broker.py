from datetime import datetime
from uuid import UUID
import httpx
from sqlalchemy import ForeignKey, DateTime
from sqlalchemy.orm import Mapped, mapped_column
from backend.models import Base
from urllib.parse import urlsplit


class Broker(Base):
    __tablename__ = "broker_connections"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    ciphertext: Mapped[bytes]
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Unavailable(Exception):
    pass


def market_data(token: str, path: str, **params):
    try:
        with httpx.Client(base_url="https://api.upstox.com/v3/", timeout=10,
                          trust_env=False, follow_redirects=False) as client:
            r = client.get(path, params=params, headers={"Authorization": "Bearer " + token,
                "Accept": "application/json", "User-Agent": "MomentumRadar/1.0"})
            if r.status_code in (401, 403):
                raise Unavailable("Upstox denied market data access. Check the token and permissions.")
            r.raise_for_status()
            data = r.json()["data"]
            if isinstance(data, dict):
                return data
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        pass
    raise Unavailable("Market data unavailable")


def authorize(token: str):
    uri = market_data(token, "feed/market-data-feed/authorize").get("authorized_redirect_uri")
    if isinstance(uri, str):
        url = urlsplit(uri)
        if url.scheme == "wss" and (url.hostname or "").endswith(".upstox.com") and url.username is None:
            return uri
    raise Unavailable("Invalid feed response")
