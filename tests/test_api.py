from unittest.mock import patch
from cryptography.fernet import Fernet
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from fastapi.testclient import TestClient
from backend.api import create_app
from backend.models import User
from backend.broker import Broker
from alembic import command
from alembic.config import Config


def test_private_dashboard(tmp_path,monkeypatch):
    url="sqlite:///"+(tmp_path/"api.db").as_posix()
    origin="https://example.org"
    for k,v in dict(DATABASE_URL=url,APP_ORIGIN=origin,SESSION_SECRET="x"*40,TOKEN_ENCRYPTION_KEY=Fernet.generate_key().decode()).items():
        monkeypatch.setenv(k,v)
    command.upgrade(Config("alembic.ini"),"head")
    engine=create_engine(url)
    with Session(engine) as db,db.begin():
        db.add(User(auth_identity="radar"))
    with TestClient(create_app()) as c:
        path="/api/v1/"
        assert c.get(path+"alerts").status_code==401
        c.auth=("radar","x"*40)
        assert c.post(path+"broker/disconnect").status_code==403
        c.headers.update({"Origin":origin})
        with patch("backend.broker.authorize",return_value="wss://example.upstox.com"):
            response=c.post(path+"broker/connect",json={"token":"test-only-secret"})
            assert response.json()=={"connected":True}
        with Session(engine) as db:
            assert b"test-only-secret" not in db.query(Broker).one().ciphertext
        assert c.get(path+"alerts").json()==[]
        assert c.get(path+"paper/trades").json()["trades"]==[]
        assert c.post(path+"broker/disconnect").json()=={"connected":False}
        data=dict(timeframe_minutes=1,ema_fast=5,ema_slow=13,rvol_threshold=1.5,risk_percent=1,exit_style="fixed")
        cid=c.post(path+"strategy/configs",json=data).json()["id"]
        assert c.post(path+"strategy/configs/"+cid+"/activate").status_code==200
        from backend.alerts import create_alert, AlertInput
        from datetime import datetime, timezone, timedelta
        from uuid import UUID
        now=datetime.now(timezone.utc)
        with Session(engine) as db,db.begin():
            uid=db.query(User).one().id
            for status in ["expired","invalidated","active"]:
                expiry=now+timedelta(minutes=-1 if status=="expired" else 1)
                row=create_alert(db,AlertInput(uid,UUID(cid),"test",status,"CALL",
                    now-timedelta(minutes=2),expiry,9,11,10,8,14,1,{"checks":["EMA","RVOL"]}))
                if status=="invalidated":
                    row.status=status
        rows=c.get(path+"alerts").json()
        assert {row["status"] for row in rows}=={"Snapshot","Expired","Invalidated"}
        for row in rows:
            assert row["checks"]==["EMA","RVOL"]
            response=c.post(path+"alerts/"+row["id"]+"/actions",json={"action":"skip"})
            assert response.status_code==(200 if row["status"]=="Snapshot" else 409)
        assert "Skipped" in {row["status"] for row in c.get(path+"alerts").json()}
    engine.dispose()
