from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4
from unittest.mock import patch

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, select, func
from sqlalchemy.orm import Session
from backend.models import User, StrategyConfig, PaperAccount, PaperTrade, PaperFill, Alert
from backend.worker import process, expire_pending


def test_signal_to_paper_fills_reconciles_in_isolated_database(tmp_path):
    url = "sqlite:///" + (tmp_path / "worker.sqlite").as_posix()
    with patch.dict("os.environ", {"DATABASE_URL": url}):
        command.upgrade(Config("alembic.ini"), "head")
    engine = create_engine(url)
    user, config = uuid4(), uuid4()
    with Session(engine) as db, db.begin():
        db.add(User(id=user, auth_identity="worker-test"))
        db.flush()
        db.add(StrategyConfig(id=config, user_id=user, version=1, status="active", parameters={
            "ema_fast":5,"ema_slow":13,"risk_percent":"1","vwap_required":True,"breakout_required":True}))
    now = int(datetime.now(timezone.utc).timestamp()*1000)
    params = {"capital":100000,"maxLots":1,"fee":20,"slippage":1}
    def quote(at,bid,ask):
        return {"key":"TEST|OPTION","at":at,"available":at,"bid":bid,"ask":ask,
                "bidQty":100,"askQty":100,"ltp":ask,"optionBar":{"h":101,"l":99}}
    event={"outcome":"ALERT","future":"TEST|FUT","bar":now-60000,"side":"CE",
           "tick":0.05,"lot":10,"symbol":"TEST","strike":100,"ratio":2,
           "end":now+3600000,"decision":now-1500,"q":quote(now-1200,99.95,100)}
    process(engine,user,config,params,event)
    process(engine,user,config,params,quote(now-700,99.95,100))
    process(engine,user,config,params,quote(now-200,106,106.05))
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Alert)) == 1
        trade=db.scalar(select(PaperTrade))
        assert trade.status == "closed"
        fills=list(db.scalars(select(PaperFill).order_by(PaperFill.filled_at)))
        assert [fill.side for fill in fills] == ["BUY","SELL"]
        account=db.scalar(select(PaperAccount))
        expected=Decimal("100000")-fills[0].price*fills[0].quantity-fills[0].fees+fills[1].price*fills[1].quantity-fills[1].fees
        assert account.cash == expected
        assert trade.realized_pnl == expected-Decimal("100000")
    event["future"]="TEST|SECOND"
    event["q"]=dict(quote(now-1200,99.95,100),key="TEST|EXPENSIVE")
    event["lot"]=1000
    process(engine,user,config,params,event)
    process(engine,user,config,params,dict(quote(now-700,99.95,100),key="TEST|EXPENSIVE",bidQty=2000,askQty=2000))
    with Session(engine) as db:
        skipped=db.scalar(select(PaperTrade).filter_by(instrument_key="TEST|EXPENSIVE"))
        assert skipped.status == "rejected"
        assert skipped.reason == "One lot exceeds the risk budget"
    with Session(engine) as db,db.begin():
        skipped=db.scalar(select(PaperTrade).filter_by(instrument_key="TEST|EXPENSIVE"))
        skipped.status="pending"
        db.get(Alert,skipped.alert_id).expires_at=datetime.fromtimestamp((now-100)/1000,timezone.utc)
    expire_pending(engine,user)
    with Session(engine) as db:
        skipped=db.scalar(select(PaperTrade).filter_by(instrument_key="TEST|EXPENSIVE"))
        assert skipped.status == "rejected"
        assert skipped.reason == "Entry window expired without a fill"
    event["future"]="TEST|THIRD"
    event["q"]=dict(quote(now-1200,99.95,100),key="TEST|FEES")
    event["lot"]=10
    with patch.dict("os.environ",{"PAPER_FEE_MODEL":"nse_options_2026_estimate"}):
        process(engine,user,config,params,event)
        process(engine,user,config,params,dict(quote(now-700,99.95,100),key="TEST|FEES"))
        process(engine,user,config,params,dict(quote(now-200,106,106.05),key="TEST|FEES"))
    with Session(engine) as db:
        trade=db.scalar(select(PaperTrade).filter_by(instrument_key="TEST|FEES"))
        fills=list(db.scalars(select(PaperFill).filter_by(trade_id=trade.id).order_by(PaperFill.filled_at)))
        assert trade.status=="closed"
        assert [f.fee_model for f in fills]==["nse_options_2026_estimate"]*2
        assert all(f.fees>Decimal("20") for f in fills)
        assert trade.realized_pnl==(fills[1].price-fills[0].price)*fills[0].quantity-sum(f.fees for f in fills)
