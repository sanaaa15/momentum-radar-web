"""Compare two exit targets on actual local paper entries using intraday candles.

This is an observational, candle-based experiment. It never changes live settings
or the paper account. The entry candle is excluded to avoid assuming what happened
after the entry within that candle.
"""
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

import httpx
from cryptography.fernet import Fernet
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from backend.broker import Broker
from backend.models import Alert, AlertSnapshot, PaperFill, PaperTrade, User


def outcome(bars, *, start, entry, quantity, stop, target, tick, entry_fee, cutoff, exit_fee=20):
    # Candles describe an interval, so use only bars beginning after the entry minute.
    first = (start // 60000 + 1) * 60000
    for timestamp, opening, high, low in sorted(bars):
        if timestamp < first or timestamp + 60000 > cutoff:
            continue
        if low <= stop or high >= target:
            reason = "stop" if low <= stop else "target"
            raw = min(opening, stop) if reason == "stop" else target
            price = max(tick, raw - tick)
            net = (price-entry)*quantity-entry_fee-exit_fee
            return {"reason": reason, "net": round(net, 2)}
    return {"reason": "unresolved", "net": None}


def main():
    root = Path(__file__).resolve().parent.parent
    secrets = dict(line.split("=", 1) for line in (root / ".env.local").read_text().splitlines() if "=" in line)
    engine = create_engine("sqlite:///" + (root / "local-radar.db").as_posix())
    entries=[]
    with Session(engine) as db:
        owner=db.scalar(select(User).filter_by(auth_identity="radar"))
        token=Fernet(secrets["TOKEN_ENCRYPTION_KEY"].encode()).decrypt(db.get(Broker,owner.id).ciphertext).decode()
        for trade in db.scalars(select(PaperTrade).filter_by(user_id=owner.id).order_by(PaperTrade.created_at)):
            fill=db.scalar(select(PaperFill).filter_by(trade_id=trade.id,side="BUY").order_by(PaperFill.filled_at))
            if not fill: continue
            alert=db.get(Alert,trade.alert_id)
            snapshot=db.get(AlertSnapshot,alert.id).market_conditions
            time=fill.filled_at.replace(tzinfo=timezone.utc) if fill.filled_at.tzinfo is None else fill.filled_at
            entries.append(dict(key=trade.instrument_key,contract=snapshot.get("contract",trade.instrument_key),
                start=int(time.timestamp()*1000),entry=float(fill.price),quantity=fill.quantity,
                fee=float(fill.fees),stop=float(alert.stop),target=float(alert.target),tick=float(snapshot["tick"])))
    if not entries:
        print("No filled paper entries available.")
        return
    cache={}
    now=datetime.now(timezone.utc)
    today=now.astimezone(ZoneInfo("Asia/Kolkata")).date()
    with httpx.Client(trust_env=False,timeout=20,headers={"Authorization":"Bearer "+token,
            "Accept":"application/json","User-Agent":"MomentumRadar/1.0"}) as client:
        for item in entries:
            entry_day=datetime.fromtimestamp(item["start"]/1000, timezone.utc).astimezone(ZoneInfo("Asia/Kolkata")).date()
            if entry_day!=today:
                cache[item["key"]]=None
                continue
            key=item["key"]
            if key not in cache:
                response=client.get("https://api.upstox.com/v3/historical-candle/intraday/"+quote(key,safe="")+"/minutes/1")
                if response.status_code!=200:
                    cache[key]=None
                    continue
                candles=response.json().get("data",{}).get("candles",[])
                cache[key]=[(int(datetime.fromisoformat(row[0]).timestamp()*1000),float(row[1]),float(row[2]),float(row[3])) for row in candles]
    print("Intraday diagnostic at",now.isoformat(),"using completed one-minute candles; excludes entry candle.")
    print("Assumptions: actual paper entry, INR 20 exit fee, one tick exit slippage, stop first if both touched; no order book.")
    for item in entries:
        bars=cache.get(item["key"])
        if not bars:
            print(item["contract"],"unavailable")
            continue
        args=dict(start=item["start"],entry=item["entry"],quantity=item["quantity"],stop=item["stop"],
                  tick=item["tick"],entry_fee=item["fee"],cutoff=int(now.timestamp()*1000))
        original=outcome(bars,target=item["target"],**args)
        small=outcome(bars,target=item["entry"]+5*item["tick"],**args)
        print(item["contract"],"current",original,"five-tick",small)
    print("This does not compare entry algorithms, estimate spreads, or establish which strategy is better.")


if __name__ == "__main__":
    main()
