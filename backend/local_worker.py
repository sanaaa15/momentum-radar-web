"""Run a single local simulation worker or notification delivery process."""
import os
import sys
import asyncio
from pathlib import Path

root = Path(__file__).resolve().parent.parent
for line in (root / ".env.local").read_text().splitlines():
    if "=" in line:
        key, value = line.split("=", 1)
        os.environ[key] = value
os.environ["DATABASE_URL"] = "sqlite:///" + (root / "local-radar.db").as_posix()
os.environ.update(PAPER_CAPITAL="100000", MAX_LOTS="1", FEE_PER_FILL="20", SLIPPAGE_TICKS="1")
os.environ["VAPID_PRIVATE_KEY"] = str(root / ".vapid-local.pem")
os.environ["VAPID_SUBJECT"] = "https://momentum-radar-web.pages.dev"
if sys.argv[1:] == ["scanner"]:
    from backend.worker import run
    asyncio.run(run())
elif sys.argv[1:] == ["push"]:
    import time
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session
    from backend.push import deliver
    engine = create_engine(os.environ["DATABASE_URL"], hide_parameters=True, pool_pre_ping=True)
    while True:
        with Session(engine) as db, db.begin():
            busy = deliver(db)
        if not busy:
            time.sleep(1)
else:
    raise SystemExit("Expected scanner or push")
