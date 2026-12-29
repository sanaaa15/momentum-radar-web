"""Run one read-only scanner per private deployment."""
import asyncio,json,os,uuid
from datetime import datetime,timedelta,timezone
from decimal import Decimal as D, ROUND_CEILING
from cryptography.fernet import Fernet
from sqlalchemy import create_engine,select
from sqlalchemy.orm import Session
from backend.alerts import AlertInput,create_alert
from backend.models import User,Alert,PaperAccount,PaperTrade,StrategyConfig
from backend.broker import Broker
from backend.notification_outbox import enqueue_alert
from backend.paper_store import record_fill
from backend.paper_execution import Book,ExecutionAssumptions,estimate_fill
from backend.paper_costs import nse_options_2026
from backend.replay import settings,IST


def instant(ms):
    return datetime.fromtimestamp(ms/1000,timezone.utc)

def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def number(value):
    return D(str(value))

def expire_pending(engine, uid):
    now=datetime.now(timezone.utc)
    with Session(engine) as db, db.begin():
        rows=db.scalars(select(PaperTrade).join(Alert,Alert.id==PaperTrade.alert_id)
            .where(PaperTrade.user_id==uid,PaperTrade.status=="pending",Alert.expires_at<=now)
            .with_for_update()).all()
        for trade in rows:
            trade.status="rejected"
            trade.reason="Entry window expired without a fill"


def process(engine,uid,cid,params,event):
    q=event.get("q",event)
    now=datetime.now(timezone.utc)
    if not now-timedelta(seconds=3)<=instant(q["at"])<=instant(q["available"])<=now:
        return
    fee_mode=os.getenv("PAPER_FEE_MODEL","flat_v1")
    if fee_mode not in ("flat_v1","nse_options_2026_estimate"):
        raise ValueError("Invalid paper fee model")
    fee_estimator=nse_options_2026 if fee_mode=="nse_options_2026_estimate" else None
    with Session(engine) as db, db.begin():
        account=db.scalar(select(PaperAccount).filter_by(user_id=uid).with_for_update())
        if not account:
            account=PaperAccount(user_id=uid,starting_capital=params["capital"],cash=number(params["capital"]))
            db.add(account)
            db.flush()
        if event.get("outcome")=="ALERT":
            key=f'{cid}:{event["future"]}:{event["bar"]}:{event["side"]}'
            if db.scalar(select(Alert.id).filter_by(user_id=uid,dedup_key=key)):
                return
            cfg=db.get(StrategyConfig,cid)
            if cfg.status!="active":
                return
            tick=number(event["tick"])
            entry=number(q["ask"])
            bar=q["optionBar"]
            distance=max(tick,((number(bar["h"])-number(bar["l"]))*D("1.5")/tick).to_integral_value(rounding=ROUND_CEILING)*tick)
            if entry<=distance or entry%tick:
                return
            lot=event["lot"]
            checks=["EMA","RVOL"]
            if cfg.parameters.get("vwap_required",True):
                checks.append("VWAP")
            if cfg.parameters.get("breakout_required",True):
                checks.append("Breakout")
            snapshot=dict(q,checks=checks,contract=f'{event["symbol"]} {event["strike"]} {event["side"]}',
                ema=f'{cfg.parameters["ema_fast"]}/{cfg.parameters["ema_slow"]}',rvol=round(event["ratio"],2),
                tick=str(tick),end=event["end"],risk=cfg.parameters["risk_percent"],fee_model=fee_mode)
            alert=create_alert(db,AlertInput(uid,cid,q["key"],key,"CALL" if event["side"]=="CE" else "PUT",
                instant(event["decision"]),instant(event["decision"])+timedelta(minutes=1),
                entry-tick if entry>tick else entry,entry+tick,entry,entry-distance,entry+2*distance,lot,snapshot))
            enqueue_alert(db,uid,alert.id,alert.id)
            existing=db.scalar(select(PaperTrade.id).filter_by(account_id=account.id,instrument_key=q["key"]).where(PaperTrade.status.in_(["open","pending"])))
            if not existing:
                db.add(PaperTrade(account_id=account.id,user_id=uid,alert_id=alert.id,instrument_key=q["key"]))
            return
        from backend.models import AlertSnapshot
        query=select(PaperTrade,Alert,AlertSnapshot.market_conditions).join(Alert,Alert.id==PaperTrade.alert_id).join(AlertSnapshot,Alert.id==AlertSnapshot.alert_id).where(
            PaperTrade.account_id==account.id,PaperTrade.instrument_key==q["key"],PaperTrade.status.in_(["pending","open"]))
        for t,a,s in db.execute(query):
            buying=t.status=="pending"
            lot=a.lot_size
            tick=number(s["tick"])
            model=ExecutionAssumptions(tick,params["slippage"],number(params["fee"]),D(0),timedelta(seconds=3),fee_estimator)
            book=Book(q["key"],number(q["bid"]),number(q["ask"]),q["bidQty"],q["askQty"],instant(q["at"]),instant(q["available"]))
            if buying:
                if now>=utc(a.expires_at):
                    t.status="rejected"
                    t.reason="Entry window expired"
                    continue
                if (instant(q["at"])-utc(a.triggered_at)).total_seconds()<.25:
                    continue
                if not a.entry_low<=book.ask<=a.entry_high or 2*(book.ask-book.bid)>D(".02")*(book.bid+book.ask):
                    continue
                if fee_estimator:
                    buy_fee=fee_estimator("BUY",book.ask+tick*model.slippage_ticks,lot)
                    sell_fee=fee_estimator("SELL",max(tick,a.stop-tick*model.slippage_ticks),lot)
                else:
                    buy_fee=sell_fee=model.fixed_fee
                budget=number(account.starting_capital)*number(s["risk"])/100-buy_fee-sell_fee
                qty=lot*min(params["maxLots"],int(budget//((book.ask-a.stop+2*tick*model.slippage_ticks)*lot)))
                if qty<=0:
                    t.status="rejected"
                    t.reason="One lot exceeds the risk budget"
                    continue
            else:
                if a.stop<book.bid<a.target and now<instant(s["end"])-timedelta(minutes=15):
                    continue
                qty=t.quantity
            estimate=estimate_fill(instrument_key=q["key"],side="BUY" if buying else "SELL",requested_quantity=qty,lot_size=lot,
                cash=account.cash,owned_quantity=t.quantity,book=book,now=now,assumptions=model)
            if estimate.fill:
                record_fill(db,user_id=uid,account_id=account.id,trade_id=t.id,event_id=uuid.uuid5(t.id,str(q["at"])),fill=estimate.fill,filled_at=book.received_at,fee_model=fee_mode)
            elif buying:
                t.status="rejected"
                t.reason=estimate.reason.replace("_"," ").capitalize()


def current(engine):
    with Session(engine) as db:
        uid=db.scalar(select(User.id).filter_by(auth_identity="radar"))
        connection=db.get(Broker,uid) if uid else None
        config=db.scalar(select(StrategyConfig).filter_by(user_id=uid,status="active"))
        if connection and config:
            return uid,config.id,config.parameters,connection.ciphertext


async def run():
    engine=create_engine(os.environ["DATABASE_URL"],hide_parameters=True,pool_pre_ping=True)
    vault=Fernet(os.environ["TOKEN_ENCRYPTION_KEY"])
    params=settings()
    while True:
        await asyncio.sleep(5)
        state=await asyncio.to_thread(current,engine)
        day=datetime.now(IST)
        if not state or not 8<=day.hour<=15:
            continue
        uid,cid,config,encrypted=state
        with Session(engine) as db:
            tracked=list(db.scalars(select(PaperTrade.instrument_key).where(
                PaperTrade.user_id==uid,PaperTrade.status.in_(["pending","open"]))))
        proc=await asyncio.create_subprocess_exec("node","backend/session.cjs",stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,stderr=None)
        try:
            watchlist=os.getenv("SCANNER_WATCHLIST")
            proc.stdin.write(json.dumps(dict(token=vault.decrypt(encrypted).decode(),date=str(day.date()),live=True,config=config,
                watchlist=watchlist.split(",") if watchlist else None,tracked=tracked)).encode())
            await proc.stdin.drain()
            proc.stdin.close()
            check=0
            while True:
                now=datetime.now(IST)
                if now.timestamp()>=check:
                    if now.hour>=16 or await asyncio.to_thread(current,engine)!=state:
                        break
                    await asyncio.to_thread(expire_pending,engine,uid)
                    check=now.timestamp()+5
                try:
                    line=await asyncio.wait_for(proc.stdout.readline(),5)
                except TimeoutError:
                    continue
                if not line:
                    break
                await asyncio.to_thread(process,engine,uid,cid,params,json.loads(line))
        finally:
            if proc.returncode is None:
                proc.terminate()
            await proc.wait()
        await asyncio.sleep(60)


if __name__=="__main__":
    asyncio.run(run())
