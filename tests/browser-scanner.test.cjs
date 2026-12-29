const test=require('node:test')
const assert=require('node:assert/strict')
const M=require('../chrome-extension/market-api.js')
const E=require('../chrome-extension/signal-engine.js')
const {decodeFeed}=require('../chrome-extension/feed-codec.js')
const {SessionEngine,BrowserScanner}=require('../chrome-extension/browser-scanner.js')
const {encryptToken,decryptToken}=require('../chrome-extension/browser-storage.js')
const {parseKiteMaster}=require('../chrome-extension/kite-links.js')

const day='2026-12-23',T=Date.parse(day+'T09:15:00+05:30'),end=T+375*M.MIN
const future={key:'NSE_FO|123',tick:.05,expiry:'2027-01-25',side:'FUT'}
const call={key:'NSE_FO|124',tick:.05,expiry:'2026-12-29',strike:130,side:'CE',lot:10}
const put={...call,key:'NSE_FO|125',side:'PE'}
const line={symbol:'DEMO',future,options:[call,put]}
function bar(i,volume=100,sign=1){
  const c=100+sign*i,start=T+i*M.MIN
  return {key:future.key,type:'bar',start,o:c-sign,h:c+1,l:c-1,c,v:volume,available:start+M.MIN}
}
function ready(){
  const scanner=new E.Scanner(line,{start:T,end})
  for(let i=0;i<29;i++)assert.equal(scanner.evaluate(bar(i),bar(i).available,null,new Map(),true).reason,'HISTORY_ONLY')
  return scanner
}

test('dual-regime scanner starts its historical brief and opening-profile load',async()=>{
  const scanner=new BrowserScanner('test-token',{emit:()=>{},record:()=>{},taken:()=>({}),
    storage:null,strategy:new E.DualRegimeStrategy()})
  let loads=0
  scanner.engine={session:{start:Date.now()-M.MIN,end:Date.now()+60*M.MIN},open:false,
    stopTick:()=>{},snapshot:now=>({now,status:'Scanning',rows:[],risks:[]})}
  scanner.loadHistory=async()=>{loads++}
  scanner.publish=()=>{}
  await scanner.tick()
  assert.equal(loads,1)
  scanner.stop()
})

test('browser API calls fetch with the required global receiver',async()=>{
  const original=globalThis.fetch
  globalThis.fetch=function(){
    assert.equal(this,globalThis)
    return Promise.resolve({ok:true,json:async()=>({
      status:'success',data:{authorized_redirect_uri:'wss://feed.upstox.com/test'}
    })})
  }
  try{
    assert.equal(await new M.UpstoxApi('test-token').authorize(),'wss://feed.upstox.com/test')
  }finally{
    globalThis.fetch=original
  }
})

test('official SDK protobuf bytes decode market status and full feed',()=>{
  const info=decodeFeed(Buffer.from('CAIiDAoKCgZOU0VfRk8QAg==','base64'))
  assert.equal(info.type,'market_info')
  assert.equal(info.marketInfo.segmentStatus.NSE_FO,'NORMAL_OPEN')
  const bytes=Buffer.from('CAESeAoKTlNFX0ZPfDEyMxJqEmgKZgoSCQAAAAAAUFlAEP+juYiqNBhkEhoKGAjIARGamZmZmRkkQBisAiEzMzMzMzMkQCI0CjIKAkkxEQAAAAAAAFlAGQAAAAAAgFlAIQAAAAAAwFhAKQAAAAAAQFlAMOgHOKDPtYiqNBiApLmIqjQ=','base64')
  const packet=decodeFeed(bytes),market=packet.feeds['NSE_FO|123'].fullFeed.marketFF
  assert.equal(packet.type,'live_feed')
  assert.equal(packet.currentTs,1797998400000)
  assert.equal(market.ltpc.ltp,101.25)
  assert.equal(market.ltpc.ltt,1797998399999)
  assert.equal(market.marketLevel.bidAskQuote[0].bidP,10.05)
  assert.equal(market.marketOHLC.ohlc[0].vol,1000)
  assert.throws(()=>decodeFeed(bytes.subarray(0,bytes.length-2)))
})

test('regular baseline preserves 5x volume, quote freshness, spread and paper fill rules',()=>{
  const b=bar(29,500),now=b.available
  const trade={key:future.key,price:129,at:now,available:now}
  const q={key:call.key,bid:10,ask:10.1,at:now,available:now}
  assert.equal(ready().evaluate(bar(29,499),now,trade,new Map([[call.key,q]])).reason,'LOW_VOLUME')
  assert.equal(ready().evaluate(b,now,trade,new Map([[call.key,{...q,at:now-3001}]])).reason,'STALE_QUOTE')
  assert.equal(ready().evaluate(b,now,trade,new Map([[call.key,{...q,ask:10.3}]])).reason,'WIDE_SPREAD')
  const signal=ready().evaluate(b,now,trade,new Map([[call.key,q]]))
  assert.equal(signal.outcome,'ALERT')
  assert.equal(signal.ratio,5)
  const paper=new E.Paper(signal)
  assert.equal(paper.step(now+249,{quote:{...q,at:now+249,available:now+249},trade}),null)
  const opened=paper.step(now+250,{quote:{...q,at:now+250,available:now+250},trade})
  assert.equal(opened.state,'OPEN');assert.equal(opened.entry,10.15)
})

test('first completed opening bar qualifies only against prior data, and history never issues entries',()=>{
  const profile={seed:Array.from({length:30},(_,i)=>[91+i*.2,89+i*.2,90+i*.2]),typical:{555:100}}
  const first={...bar(0,500),o:99,h:101,l:98,c:100.8}
  const now=first.available,trade={key:future.key,price:100.8,at:now,available:now}
  const quote={key:call.key,bid:10,ask:10.1,at:now,available:now}
  const scanner=new E.Scanner(line,{start:T,end})
  scanner.profile=profile
  const row=scanner.evaluate(first,now,trade,new Map([[call.key,quote]]))
  assert.equal(row.outcome,'ALERT');assert.equal(row.baseline_kind,'opening')
  assert.equal(new Date(row.decision+19800000).toISOString().slice(11,16),'09:16')
  const seeded=new E.Scanner(line,{start:T,end});seeded.profile=profile
  assert.equal(seeded.evaluate(first,now,trade,new Map([[call.key,quote]]),true).reason,'HISTORY_ONLY')
})

test('session consumes simultaneous trade and quote before the completed candle, tracks only selected risks',()=>{
  const records=[],alerts=[],risks=[],taken={}
  const session=new SessionEngine([line],{start:T,end},{record:r=>records.push(r),alert:a=>alerts.push(a),risk:r=>risks.push(r),taken:()=>taken})
  session.receive({type:'market_info',marketInfo:{segmentStatus:{NSE_FO:'NORMAL_OPEN'}}},T)
  const now=T+30*M.MIN
  const raw=Array.from({length:29},(_,i)=>{
    const b=bar(i)
    return [new Date(b.start).toISOString(),b.o,b.h,b.l,b.c,b.v]
  })
  session.seed(future.key,raw,now-1000)
  const b=bar(29,500)
  const packet={type:'live_feed',currentTs:now,feeds:{
    [future.key]:{fullFeed:{marketFF:{ltpc:{ltp:129,ltt:now},marketOHLC:{ohlc:[{interval:'I1',ts:b.start,open:b.o,high:b.h,low:b.l,close:b.c,vol:b.v}]}}}},
    [call.key]:{fullFeed:{marketFF:{marketLevel:{bidAskQuote:[{bidP:10,askP:10.1}]}}}}
  }}
  assert.equal(session.receive(packet,now),true)
  assert.equal(alerts.length,1);assert.equal(alerts[0].analysis.strike,130)
  assert.equal(session.snapshot(now).status,'Scanning')
  assert.ok(session.wanted().has(call.key))
  const id=E.publicId(alerts[0])
  const q={type:'quote',key:call.key,bid:9.5,ask:9.6,at:now+300,available:now+300}
  session.quote(session.lines.get(future.key),q,now+300)
  assert.equal(risks.length,0)
  taken[id]={row:alerts[0],triggered:false}
  session.quote(session.lines.get(future.key),{...q,at:now+400,available:now+400},now+400)
  assert.equal(risks.length,1);assert.ok(risks[0].drop>=5)
  session.quote(session.lines.get(future.key),{...q,at:now+500,available:now+500},now+500)
  assert.equal(risks.length,1)
})

test('paper exits use fresh live candles across gaps and never recovered historical candles',()=>{
  const records=[],exits=[]
  const session=new SessionEngine([line],{start:T,end},{record:r=>records.push(r),exit:e=>exits.push(e)})
  const timeline=session.lines.get(future.key)
  const signal={symbol:'DEMO',future:future.key,option:call.key,decision:T,side:'CE',
    end,entry_until:end-M.MIN,lot:10,atr:1}
  const position=new E.Paper(signal)
  Object.assign(position.row,{state:'OPEN',entry:10,filled:T+1000,stop:99,target:103})
  timeline.positions.push(position)
  session.receive({type:'market_info',marketInfo:{segmentStatus:{NSE_FO:'NORMAL_OPEN'}}},T)
  const now=T+3*M.MIN
  const old=bar(0)
  session.seed(future.key,[[new Date(old.start).toISOString(),old.o,old.h,old.l,old.c,old.v]],now-1000)
  assert.equal(position.row.state,'OPEN')
  assert.equal(exits.length,0)
  const recent={...bar(2),o:100,h:101,l:97,c:98}
  const packet={type:'live_feed',currentTs:now,feeds:{
    [future.key]:{fullFeed:{marketFF:{ltpc:{ltp:98,ltt:now},marketOHLC:{ohlc:[
      {interval:'I1',ts:recent.start,open:recent.o,high:recent.h,low:recent.l,close:recent.c,vol:recent.v}
    ]}}}}
  }}
  session.receive(packet,now)
  assert.equal(records.at(-2).reason,'GAP')
  assert.equal(position.row.state,'EXIT')
  assert.equal(exits.length,1)
  assert.equal(exits[0].reason,'STOP')
  assert.equal(exits[0].at,now)
  session.receive(packet,now+1)
  assert.equal(exits.length,1)
})

test('late live candles do not create paper exit alerts',()=>{
  const p=new E.Paper({symbol:'DEMO',future:future.key,option:call.key,decision:T,side:'CE',
    end,entry_until:end-M.MIN,lot:10,atr:1})
  Object.assign(p.row,{state:'OPEN',entry:10,filled:T+1000,stop:99,target:103})
  const stale={...bar(2),o:100,h:101,l:97,c:98,available:T+10*M.MIN}
  assert.equal(p.step(stale.available,{completed:stale}),null)
  assert.equal(p.row.state,'OPEN')
})

test('web scanner exposes option book imbalance and does not open paper positions',()=>{
  const timeline=new E.Timeline(line,{start:T,end},{paper:false})
  timeline.scanner=ready()
  const candle=bar(29,500),now=candle.available
  timeline.record(now,{type:'trade',key:future.key,price:129,at:now,available:now})
  timeline.record(now,{type:'quote',key:call.key,bid:10,ask:10.1,bidQty:300,askQty:200,at:now,available:now})
  const [signal]=timeline.record(now,candle)
  assert.equal(signal.outcome,'ALERT')
  assert.equal(E.publicSignal(signal).analysis.depthRatio,1.5)
  assert.equal(E.publicSignal({...signal,ask_qty:0}).analysis.depthRatio,null)
  assert.equal(timeline.positions.length,0)
})

test('open paper positions recover from the journal without restoring closed positions',()=>{
  const session=new SessionEngine([line],{start:T,end})
  const signal={symbol:'DEMO',future:future.key,option:call.key,decision:T,side:'CE',
    end,entry_until:end-M.MIN,lot:10,atr:1}
  const open={...signal,state:'OPEN',entry:10,filled:T+1000,stop:99,target:103}
  const closed={...open,decision:T+100,filled:T+1100,state:'CLOSED',exit:11}
  session.restorePaper([{row:open},{row:{...closed,state:'OPEN'}},{row:closed}],T+2*M.MIN)
  const positions=session.lines.get(future.key).positions
  assert.equal(positions.length,1)
  const current={...bar(2),o:100,h:101,l:97,c:98}
  assert.equal(positions[0].step(current.available,{completed:current}).reason,'STOP')
})

test('historical opening profile and daily summary use earlier sessions only',()=>{
  const raw=[]
  for(let i=6;i>=1;i--){
    const d=M.addDays(day,-i),start=M.dayStart(d)
    for(const slot of [...Array.from({length:14},(_,n)=>555+n),...Array.from({length:30},(_,n)=>871+2*n)]){
      raw.push([new Date(start+slot*M.MIN).toISOString(),100,101,99,100,100*i])
    }
  }
  raw.push([new Date(T).toISOString(),100,101,99,100,1e6])
  const profile=M.openingProfile(raw,day)
  assert.equal(profile.seed.length,30);assert.equal(profile.typical[555],350)
  const daily=Array.from({length:7},(_,i)=>[new Date(M.dayStart(M.addDays(day,-7+i))).toISOString(),100,120,90,100+i,i===6?400:100])
  const move=M.dailyMove(daily,M.addDays(day,-1),M.addDays(day,-2))
  assert.ok(move.change>0);assert.equal(move.volumeRatio,4)
})

test('dual-regime strategy applies opening breakout and intraday five-bar gates',()=>{
  const profile={previousHigh:100,previousLow:90,prevAtr5m:2,volumeByMinute:{555:100,566:100}}
  const strategy=new E.DualRegimeStrategy(profile)
  const opening={bar:T,decision:T+M.MIN,high:102,low:99,close:101.5,range:3,volume:150}
  assert.equal(strategy.direction(opening), 'CE')
  assert.equal(opening.riskDistance,1)
  assert.equal(opening.maxSpread,.025)
  const intraday=new E.DualRegimeStrategy(profile)
  for(let i=0;i<5;i++)intraday.observe({bar:T+i*M.MIN,high:100+i,low:98+i,close:99+i,volume:100})
  const regular={bar:T+11*M.MIN,decision:T+11*M.MIN,high:106,low:104,close:105.5,
    volume:180,range:2,ema5:105,ema13:104,vwap:104.2,atr:1}
  assert.equal(intraday.direction(regular),'CE')
  assert.equal(regular.maxSpread,.012)
  assert.equal(regular.riskDistance,1)
})

test('enhanced alerts require fresh Greek delta and two-lot depth',()=>{
  const profile={previousHigh:99,previousLow:90,prevAtr5m:2,volumeByMinute:{555:100}}
  const strategy=new E.DualRegimeStrategy(profile),scanner=new E.Scanner(line,{start:T,end},strategy)
  const first={...bar(0,200),o:99,h:102,l:98,c:101.5}
  const now=first.available,trade={key:future.key,price:101.5,at:now,available:now}
  const thin={key:call.key,bid:10,ask:10.1,bidQty:10,askQty:19,delta:.5,at:now,available:now}
  assert.equal(scanner.evaluate(first,now,trade,new Map([[call.key,thin]])).reason,'OPTION_LIQUIDITY')
  const scanner2=new E.Scanner(line,{start:T,end},new E.DualRegimeStrategy(profile))
  const good={...thin,bidQty:20,askQty:20}
  const signal=scanner2.evaluate(first,now,trade,new Map([[call.key,good]]))
  assert.equal(signal.outcome,'ALERT')
  assert.equal(signal.regime,'OPENING')
  assert.equal(signal.optionRisk,.5)
  assert.equal(E.publicSignal(signal).analysis.delta,.5)
})

test('enhanced paper fill applies tick slippage, 2R target, cost breakeven and net charges',()=>{
  const paper=new E.Paper({symbol:'DEMO',future:future.key,option:call.key,decision:T,side:'CE',end,
    entry_until:end-M.MIN,lot:1000,tick:.05,atr:1,optionRisk:.5,riskDistance:1,timeStop:8,regime:'OPENING'})
  const q={key:call.key,bid:10,ask:10.1,at:T+1000,available:T+1000}
  const filled=paper.step(T+1000,{quote:q,trade:{key:future.key,price:100,at:T+1000,available:T+1000}})
  assert.equal(filled.entry,10.15)
  assert.equal(filled.target,11.15)
  const trail=paper.step(T+2000,{quote:{...q,bid:10.65,ask:10.7,at:T+2000,available:T+2000}})
  assert.equal(trail,null)
  assert.ok(paper.row.stop>paper.row.entry)
  const exit=paper.step(T+3000,{quote:{...q,bid:paper.row.stop-.02,ask:paper.row.stop,at:T+3000,available:T+3000}})
  assert.equal(exit.state,'EXIT')
  const closed=paper.step(T+3500,{quote:{...q,bid:10.1,ask:10.2,at:T+3500,available:T+3500}})
  assert.equal(closed.state,'CLOSED')
  assert.ok(closed.estimatedCosts>40)
  assert.ok(closed.net<closed.gross)
})

test('browser vault encrypts with a non-exportable key and authenticates ciphertext',async()=>{
  const record=await encryptToken('test-only-placeholder')
  assert.equal(record.key.extractable,false)
  assert.ok(!Buffer.from(record.ciphertext).includes(Buffer.from('test-only-placeholder')))
  const restored=structuredClone(record)
  assert.equal(await decryptToken(restored),'test-only-placeholder')
  const broken=new Uint8Array(restored.ciphertext);broken[0]^=1
  await assert.rejects(()=>decryptToken({...restored,ciphertext:broken}))
})

test('Kite master lookup uses exact exchange ID, expiry, strike and option type',()=>{
  const map=parseKiteMaster('instrument_token,exchange_token,tradingsymbol,expiry,strike,instrument_type,segment\n37691138,147231,TATASTEEL26DEC160CE,2026-12-29,160,CE,NFO-OPT\n')
  assert.equal(map.get('147231|2026-12-29|160|CE'),'https://kite.zerodha.com/chart/web/tvc/NFO-OPT/TATASTEEL26DEC160CE/37691138')
  assert.equal(map.get('147231|2026-12-29|160|PE'),undefined)
})
