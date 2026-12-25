from datetime import datetime,date
from zoneinfo import ZoneInfo
import os,json,subprocess,uuid
from sqlalchemy import Table,select,update
from fastapi import HTTPException,Depends
from backend.models import StrategyConfig
from backend.broker import Broker

IST=ZoneInfo("Asia/Kolkata")


def settings():
    import math
    values=dict(capital=float(os.environ["PAPER_CAPITAL"]),maxLots=int(os.environ["MAX_LOTS"]),
                fee=float(os.environ["FEE_PER_FILL"]),slippage=int(os.environ["SLIPPAGE_TICKS"]))
    if not all(math.isfinite(x) and x>0 for x in values.values()):
        raise ValueError("Invalid simulation settings")
    return values


def install(app,account,vault,engine):
    from sqlalchemy import MetaData, Column, Uuid
    table=Table("replay_sessions",MetaData(),*(Column(k,Uuid,primary_key=k=="id") for k in ("id","user_id","strategy_id")),autoload_with=engine)

    @app.post("/api/v1/replays")
    def load(body:dict,owner=Depends(account)):
        db,uid=owner
        try:
            day=date.fromisoformat(body["date"])
            if day>=datetime.now(IST).date():
                raise ValueError
            cid=uuid.UUID(body["config_id"]) if body.get("config_id") else None
        except (KeyError,ValueError,TypeError,AttributeError):
            raise HTTPException(422)
        config=db.scalar(select(StrategyConfig).filter_by(user_id=uid).where(
            StrategyConfig.id==cid if cid else StrategyConfig.status=="active"))
        connection=db.get(Broker,uid)
        if not config or not connection:
            raise HTTPException(409,"Connect Upstox and select a strategy first")
        params=settings()
        data=dict(date=str(day),config=config.parameters,**params)
        try:
            proc=subprocess.run(["node","backend/session.cjs"],input=json.dumps(dict(data,token=vault.decrypt(connection.ciphertext).decode())),
                text=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=600,check=True)
            payload=json.loads(proc.stdout)
        except (subprocess.SubprocessError,ValueError):
            raise HTTPException(503,"Historical data unavailable") from None
        rid=uuid.uuid4()
        db.execute(table.insert().values(id=rid,user_id=uid,strategy_id=config.id,payload=dict(payload,**data),state="READY",cursor=payload["session"]["start"]))
        return frame(rid,payload["session"]["start"],dict(payload,**data),"READY")

    def frame(rid,cursor,payload,state):
        current=next((e for e in reversed(payload["events"]) if e["now"]<=cursor),None)
        return dict(id=rid,clock=datetime.fromtimestamp(cursor/1000,IST).strftime("%H:%M:%S"),
                    cash=current["cash"] if current else payload["capital"],trades=current["trades"] if current else [],state=state)

    @app.post("/api/v1/replays/{rid}/control")
    def control(rid:uuid.UUID,body:dict,owner=Depends(account)):
        db,uid=owner
        query=(table.c.id==rid)&(table.c.user_id==uid)
        row=db.execute(select(table).where(query).with_for_update()).first()
        if not row:
            raise HTTPException(404)
        action=body.get("action")
        if action not in ("Next Minute","Run to Close","Play","Pause","tick"):
            raise HTTPException(422)
        end=row.payload["session"]["end"]
        cursor=row.cursor
        state="RUNNING" if action=="Play" else row.state if action=="tick" else "PAUSED"
        if action=="Run to Close":
            cursor=end
        elif action=="Next Minute" or action=="tick" and state=="RUNNING":
            cursor=min(end,cursor+60000)
        if cursor==end:
            state="COMPLETED"
        db.execute(update(table).where(query).values(cursor=cursor,state=state))
        return frame(rid,cursor,row.payload,state)
