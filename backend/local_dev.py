"""Private local development server. Never bind this server to a public interface."""
import os
import secrets
from pathlib import Path
from cryptography.fernet import Fernet
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from alembic import command
from alembic.config import Config
from backend.models import User

root = Path(__file__).resolve().parent.parent
secret_file = root / ".env.local"
if not secret_file.exists():
    secret_file.write_text("SESSION_SECRET=" + secrets.token_urlsafe(32) + "\nTOKEN_ENCRYPTION_KEY=" + Fernet.generate_key().decode() + "\n")
for line in secret_file.read_text().splitlines():
    if "=" in line:
        key, value = line.split("=", 1)
        os.environ[key] = value
os.environ["DATABASE_URL"] = "sqlite:///" + (root / "local-radar.db").as_posix()
os.environ["APP_ORIGIN"] = "http://127.0.0.1:8912"
os.environ["LOCAL_STATIC_DIR"] = str(root / "momentum-web" / "out")
command.upgrade(Config(str(root / "alembic.ini")), "head")
engine = create_engine(os.environ["DATABASE_URL"])
with Session(engine) as db, db.begin():
    if db.scalar(select(User.id).filter_by(auth_identity="radar")) is None:
        db.add(User(auth_identity="radar"))
engine.dispose()
import uvicorn
uvicorn.run("backend.api:create_app", factory=True, host="127.0.0.1", port=8912, log_level="warning")
