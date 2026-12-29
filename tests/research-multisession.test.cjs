const {test}=require('node:test')
const assert=require('node:assert/strict')
const {scan,simulateDay,summarize,analyze}=require('../backend/research_multisession.cjs')
const {estimatedOptionFee}=require('../backend/research_costs.cjs')

test('NSE options fee estimate includes brokerage, transaction fees, GST and side taxes',()=>{
 assert.equal(estimatedOptionFee(10000,'BUY','nse2026'),28.10)
 assert.equal(estimatedOptionFee(10000,'SELL','nse2026'),42.80)
 assert.equal(estimatedOptionFee(10000,'BUY','flat'),20)
})

function fixture(nextVolume){
 const signal={symbol:'TEST',side:'CE',option:'option',future:'future',decision:60000,lot:1,tick:1,atr:1,close:100}
 const future=new Map([['future',new Map([[60000,{c:98}]])]])
 const options=new Map([['option',new Map([
  [0,{h:12,l:10,v:100}],
  [60000,{o:10,h:20,l:5,c:10,v:nextVolume}],
  [120000,{o:12,h:13,l:11,c:12,v:100}],
 ])]])
 return {signal,future,options}
}
test('candle execution uses prior volume, charges fees and resolves ambiguous bars at stop',()=>{
 const run=volume=>{
  const f=fixture(volume)
  return simulateDay('test',{start:0,end:180000},[f.signal],f.future,f.options,{kind:'current'},100000).trades[0]
 }
 assert.deepEqual(run(0),run(100000))
 const trade=run(1)
 assert.equal(trade.reason,'stop')
 assert.equal(trade.net,-44)
 assert.equal(trade.fees,40)
 const f=fixture(1)
 const session=simulateDay('test',{start:0,end:180000},[f.signal],f.future,f.options,{kind:'current'},100000)
 assert.equal(session.cash,99956)
})
test('earlier extension exits on completed underlying signal with option next-open price',()=>{
 const f=fixture(1)
 const t=simulateDay('test',{start:0,end:180000},[f.signal],f.future,f.options,{kind:'legacy'},100000).trades[0]
 assert.equal(t.reason,'stop')
 assert.equal(t.net,-40)
})
test('earlier web strategy trails an underlying stop after a favorable move',()=>{
 const f=fixture(100)
 f.signal.strong=true
 // The old web strategy also needs the prior option candle to meet its own quality gate.
 f.options.get('option').set(0,{o:9,h:12,l:9,c:12,v:100})
 f.options.get('option').set(180000,{o:12,h:13,l:11,c:12,v:100})
 f.future.get('future').set(60000,{c:102})
 f.future.get('future').set(120000,{c:100})
 const t=simulateDay('test',{start:0,end:1200000},[f.signal],f.future,f.options,{kind:'web'},100000).trades[0]
 assert.equal(t.reason,'stop')
 assert.equal(t.underlyingStop,101)
})
test('drawdown is calculated from realized closes and reports unresolved trades',()=>{
 const s=summarize([{state:'closed',closed:1,symbol:'A',net:-50,fees:40},
  {state:'closed',closed:2,symbol:'B',net:20,fees:40},{state:'open'},{state:'skipped'}])
 assert.equal(s.net,-30)
 assert.equal(s.maxRealizedDrawdown,50)
 assert.equal(s.unresolved,1)
 assert.equal(s.skipped,1)
})
test('sampled equity accounts for costs and never uses an unfinished bar',()=>{
 const f=fixture(1)
 f.options.get('option').set(60000,{o:10,h:12,l:9,c:10,v:100})
 f.options.get('option').delete(120000)
 const r=simulateDay('test',{start:0,end:1200000},[f.signal],f.future,f.options,{kind:'current'},100000)
 const mark=r.marks.find(x=>x.at===120000)
 assert.equal(mark.equity,99958)
 assert.ok(r.unmarkedMinutes>0)
})
test('research guard allows only one position at a time',()=>{
 const f=fixture(100)
 const second={...f.signal,symbol:'SECOND'}
 const r=simulateDay('test',{start:0,end:180000},[f.signal,second],f.future,f.options,{kind:'current',guard:true},100000)
 assert.equal(r.trades.filter(t=>t.reason==='one position limit').length,1)
 assert.equal(r.trades.filter(t=>t.state==='closed').length,1)
})
test('research daily guard blocks new entries after a gap loss',()=>{
 const signal={symbol:'A',side:'CE',option:'o',future:'f',decision:60000,lot:100,tick:1,atr:1,close:100}
 const later={...signal,symbol:'B',decision:180000}
 const options=new Map([['o',new Map([
  [0,{h:101,l:100,v:10000}],
  [60000,{o:100,h:102,l:100,c:101,v:10000}],
  [120000,{o:50,h:55,l:40,c:50,v:10000}],
  [180000,{o:50,h:55,l:49,c:50,v:10000}]
 ])]])
 const r=simulateDay('test',{start:0,end:1200000},[signal,later],new Map(),options,{kind:'current',guard:true},100000)
 assert.equal(r.trades[0].state,'closed')
 assert.ok(r.trades[0].net < -2000)
 assert.equal(r.trades[1].reason,'daily realized loss guard')
})
test('research quality and fee gates use only signal data and estimated costs',()=>{
 const f=fixture(100)
 const run=(signal,variant)=>simulateDay('test',{start:0,end:1200000},[signal],f.future,f.options,
  {kind:'current',...variant},100000,'nse2026').trades[0]
 assert.equal(run({...f.signal,ratio:2,body:.8},{minRvol:2.5}).reason,'research volume threshold')
 assert.equal(run({...f.signal,ratio:3,body:.4},{minBody:.5}).reason,'research candle strength')
 assert.equal(run({...f.signal,ratio:3,body:.8},{target_ticks:1,rewardToFee:2}).reason,'target reward below estimated costs')
})
test('percentage stop and target are rounded to valid ticks',()=>{
 const signal={symbol:'TEST',side:'CE',option:'o',future:'f',decision:60000,lot:500,tick:.05,atr:1,close:100}
 const options=new Map([['o',new Map([
  [0,{h:10.3,l:10,v:1000}],
  [60000,{o:10.10,h:10.2,l:10,c:10.1,v:1000}]
 ])]])
 const run=targetPct=>simulateDay('test',{start:0,end:1200000},[signal],new Map(),options,
  {kind:'current',stopPct:.02,targetPct},100000,'nse2026').trades[0]
 const five=run(.05),ten=run(.10)
 assert.ok(Math.abs(five.entry-10.15)<1e-8)
 assert.ok(Math.abs(five.stop-9.9)<1e-8)
 assert.ok(Math.abs(five.target-10.7)<1e-8)
 assert.ok(Math.abs(ten.target-11.2)<1e-8)
})
test('historical scanning ignores candles from later sessions',()=>{
 const day='2026-12-24',start=Date.parse(day+'T09:15:00+05:30')
 const history=[]
 for(let d=10;d<=23;d++)for(let m=15;m<35;m++)
  history.push([`2026-12-${d}T09:${m}:00+05:30`,100,101,99,100,100])
 for(let m=15;m<35;m++)
  history.push([`2026-12-24T09:${m}:00+05:30`,100+m-15,102+m-15,100+m-15,102+m-15,300])
 const future=['2026-12-25T09:15:00+05:30',1,1000,1,1000,100000]
 const info={symbol:'TEST',future:{key:'future',tick:.05},options:[
  {key:'CE',side:'CE',expiry:'2026-12-29',strike:1,lot:1,tick:.05},
  {key:'PE',side:'PE',expiry:'2026-12-29',strike:1,lot:1,tick:.05}]}
 const session={start,end:start+20*60000},variant={kind:'current',ema_fast:5,ema_slow:13,rvol_threshold:1.8}
 assert.deepEqual(scan(info,session,history,day,variant),scan(info,session,[...history,future],day,variant))
})
test('multi-session analysis is deterministic and reports unavailable option history',()=>{
 const day='2026-12-24',start=Date.parse(day+'T09:15:00+05:30')
 const s={symbol:'TEST',side:'CE',option:'missing',future:'future',decision:start+60000,lot:1,tick:1,atr:1,close:100}
 const data={days:[{day,session:{start,end:start+375*60000}}],histories:{future:[]},
  scans:{[day]:{extension:[s],old_web:[],current:[s],faster:[s]}},optionRaw:{},
  coverage:{[day]:{instruments:1,missingFutures:0,incompleteFutures:1}}}
 const result=analyze(data)
 assert.deepEqual(result,analyze(data))
 assert.equal(result.results.current.missingOptionSessions,1)
 assert.equal(result.results.current.skipReasons['missing option candle'],1)
 assert.equal(result.results.smaller_target.candidates,1)
})
