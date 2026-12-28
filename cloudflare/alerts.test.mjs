import test from "node:test";
import assert from "node:assert/strict";
import {snapshot} from "./alerts.mjs";
test("saved market conditions are retained and never represented as live",()=>{
  const row={symbol:"EXAMPLE",strike:100,side:"CE",decision:1700000000000,lot:10,tick:1,ratio:2,
    q:{ask:10,ltp:9,bid:8,optionBar:{h:11,l:9}}};
  const alert=snapshot("sample",{row,config:{ema_fast:5,ema_slow:13,vwap_required:true,breakout_required:false}});
  assert.equal(alert.status,"Expired");
  assert.equal(alert.stop,7);
  assert.deepEqual(alert.checks,["EMA","RVOL","VWAP"]);
  assert.equal(snapshot("bad",{row:{...row,q:{}},config:{}}),null);
});
