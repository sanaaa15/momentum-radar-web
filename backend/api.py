"""Private single-user API. Run behind TLS with Basic authentication."""
import os
import secrets
from datetime import datetime, timezone
from uuid import UUID
from cryptography.fernet import Fernet
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBasic
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, SecretStr
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from backend import broker
from backend.models import User, Alert, AlertSnapshot, AlertAction, PaperAccount, PaperTrade, PaperFill, StrategyConfig
from backend.strategy_configs import StrategyParameters, activate, create_draft
from backend.alerts import record_action


class Credential(BaseModel):
    token: SecretStr


def create_app():
    engine = create_engine(os.environ["DATABASE_URL"], hide_parameters=True, pool_pre_ping=True)
    origin = os.environ["APP_ORIGIN"]
    password = os.environ["SESSION_SECRET"].encode()
    if len(password) < 32:
        raise RuntimeError("Configure a strong SESSION_SECRET")
    vault = Fernet(os.environ["TOKEN_ENCRYPTION_KEY"])
    basic = HTTPBasic()

    def account(request: Request, credentials=Depends(basic)):
        if credentials.username != "radar" or not secrets.compare_digest(credentials.password.encode(), password):
            raise HTTPException(401, headers={"WWW-Authenticate": "Basic"})
        if request.method != "GET" and request.headers.get("origin") != origin:
            raise HTTPException(403)
        with Session(engine) as db, db.begin():
            user = db.scalar(select(User).filter_by(auth_identity="radar"))
            if not user:
                raise HTTPException(503, "Provision the owner first")
            yield db, user.id

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(CORSMiddleware, allow_origins=[origin], allow_credentials=True,
                       allow_methods=["GET","POST"], allow_headers=["Authorization","Content-Type"])

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse({"detail":"Invalid request"}, status_code=422)

    @app.get("/api/v1/broker/status")
    def status(owner=Depends(account)):
        db, uid = owner
        return {"connected": db.get(broker.Broker,uid) is not None}

    @app.post("/api/v1/broker/connect")
    def connect(body: Credential, owner=Depends(account)):
        db, uid = owner
        token = body.token.get_secret_value().strip()
        if not token.isascii() or not token.isprintable() or not 1 <= len(token) <= 4096:
            raise HTTPException(422)
        try:
            broker.authorize(token)
        except broker.Unavailable:
            raise HTTPException(403, "Unable to authorize feed") from None
        db.merge(broker.Broker(user_id=uid,ciphertext=vault.encrypt(token.encode()),updated_at=datetime.now(timezone.utc)))
        return {"connected":True}

    @app.post("/api/v1/broker/disconnect")
    def disconnect(owner=Depends(account)):
        db, uid = owner
        row = db.get(broker.Broker,uid)
        if row:
            db.delete(row)
        return {"connected":False}

    @app.get("/api/v1/alerts")
    def alerts(owner=Depends(account)):
        db, uid = owner
        query = (select(Alert,AlertSnapshot.market_conditions,AlertAction.action)
                 .join(AlertSnapshot,AlertSnapshot.alert_id==Alert.id)
                 .outerjoin(AlertAction,AlertAction.alert_id==Alert.id)
                 .where(Alert.user_id==uid).order_by(Alert.triggered_at.desc()).limit(500))
        now=datetime.now(timezone.utc)
        def state(a,action):
            if action:
                return {"skip":"Skipped","took_trade":"Traded"}[action]
            if a.status!="active":
                return a.status.title()
            expiry=a.expires_at
            if not expiry.tzinfo:
                expiry=expiry.replace(tzinfo=timezone.utc)
            return "Expired" if expiry<=now else "Snapshot"
        return [dict(**{k:s.get(k) for k in ("checks","rvol","ema","ltp","bid","ask","buy","sell","volume","ltq","bidQty","askQty")},
            expiresAt=a.expires_at if a.expires_at.tzinfo else a.expires_at.replace(tzinfo=timezone.utc),
            id=a.id,contract=s.get("contract") or a.instrument_key,direction=a.direction,
            time=a.triggered_at.replace(tzinfo=timezone.utc) if not a.triggered_at.tzinfo else a.triggered_at,
            status=state(a,action),
            entry=float(a.entry_reference),low=float(a.entry_low),high=float(a.entry_high),stop=float(a.stop),target=float(a.target),lot=a.lot_size)
            for a,s,action in db.execute(query)]

    @app.post("/api/v1/alerts/{aid}/actions")
    def decide(aid: UUID, body: dict, owner=Depends(account)):
        db,uid=owner
        alert=db.scalar(select(Alert).filter_by(id=aid,user_id=uid).with_for_update())
        if not alert:
            raise HTTPException(404)
        expiry=alert.expires_at
        if not expiry.tzinfo:
            expiry=expiry.replace(tzinfo=timezone.utc)
        if alert.status!="active" or expiry<=datetime.now(timezone.utc):
            raise HTTPException(409,"Signal no longer active")
        try:
            return {"action":record_action(*owner,aid,body.get("action","")).action}
        except LookupError:
            raise HTTPException(404)
        except (ValueError,TypeError):
            raise HTTPException(422)

    @app.get("/api/v1/strategy/configs")
    def configs(owner=Depends(account)):
        db,uid=owner
        return list(db.scalars(select(StrategyConfig).filter_by(user_id=uid).order_by(StrategyConfig.version.desc())))

    @app.post("/api/v1/strategy/configs")
    def draft(body: StrategyParameters, owner=Depends(account)):
        try:
            return {"id":create_draft(*owner,body).id}
        except ValueError:
            raise HTTPException(422)

    @app.post("/api/v1/strategy/configs/{cid}/activate")
    def enable(cid: UUID, owner=Depends(account)):
        try:
            return {"id":activate(*owner,cid).id}
        except LookupError:
            raise HTTPException(404)
        except ValueError:
            raise HTTPException(409)

    @app.get("/api/v1/paper/trades")
    def trades(owner=Depends(account)):
        db,uid=owner
        acc=db.scalar(select(PaperAccount).filter_by(user_id=uid).order_by(PaperAccount.created_at.desc()))
        rows=[]
        if acc:
            for t in db.scalars(select(PaperTrade).filter_by(account_id=acc.id).order_by(PaperTrade.created_at.desc())):
                fills=list(db.scalars(select(PaperFill).filter_by(trade_id=t.id)))
                snapshot=db.get(AlertSnapshot,t.alert_id)
                def price(side):
                    legs=[f for f in fills if f.side==side]
                    return float(sum(f.quantity*f.price for f in legs)/sum(f.quantity for f in legs)) if legs else None
                rows.append(dict(id=t.id,contract=(snapshot.market_conditions.get("contract") if snapshot else None) or t.instrument_key,status="Skipped" if t.status=="rejected" else t.status.title(),
                    quantity=sum(f.quantity for f in fills if f.side=="BUY"),net=float(t.realized_pnl),
                    entry=price("BUY"),exit=price("SELL"),fees=float(sum(f.fees for f in fills)),reason=t.reason,
                    feeModels=sorted({f.fee_model or "legacy_flat" for f in fills})))
        return {"cash":float(acc.cash) if acc else None,"trades":rows}
    from backend.replay import install
    install(app,account,vault,engine)
    from backend.push import install as install_push
    install_push(app,account)
    if os.getenv("LOCAL_STATIC_DIR"):
        from fastapi.staticfiles import StaticFiles
        app.mount("/", StaticFiles(directory=os.environ["LOCAL_STATIC_DIR"], html=True), name="local-dashboard")
    return app
