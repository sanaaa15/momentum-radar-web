// Historical snapshots never become actionable without a fresh current quote.
export function snapshot(key, stored) {
  const r = stored?.row, q = r?.q, c = stored?.config;
  if (!r || !q || !c || !Number.isFinite(r.decision) ||
      !Number.isFinite(q.ask) || !Number.isFinite(r.tick) || !r.tick ||
      !Number.isFinite(q.optionBar?.h) || !Number.isFinite(q.optionBar?.l) ||
      !Number.isFinite(r.lot) || !["CE","PE"].includes(r.side)) return null;
  const distance = Math.max(r.tick, Math.ceil((q.optionBar.h-q.optionBar.l)*1.5/r.tick)*r.tick);
  if (!(q.ask > distance)) return null;
  return {
    id:key, contract:`${r.symbol} ${r.strike} ${r.side}`,
    direction:r.side==="CE"?"CALL":"PUT", time:new Date(r.decision).toISOString(),
    expiresAt:new Date(r.decision+60000).toISOString(), status:"Expired",
    entry:q.ask, low:q.ask-r.tick, high:q.ask+r.tick,
    stop:q.ask-distance, target:q.ask+2*distance, lot:r.lot,
    rvol:r.ratio, ema:`${c.ema_fast}/${c.ema_slow}`,
    checks:["EMA","RVOL",...(c.vwap_required?["VWAP"]:[]),...(c.breakout_required?["Breakout"]:[])],
    ltp:q.ltp ?? null, bid:q.bid ?? null, ask:q.ask ?? null,
    buy:q.buy ?? null, sell:q.sell ?? null, volume:q.volume ?? null,
    ltq:q.ltq ?? null, bidQty:q.bid_qty ?? null, askQty:q.ask_qty ?? null
  };
}
