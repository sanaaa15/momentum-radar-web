// The same scanner and indicator implementation runs on both clocks.
const market=require('../chrome-extension/market-api.js')
const {Scanner}=require('../chrome-extension/signal-engine.js')
require('../chrome-extension/feed-codec.js')
const {BrowserScanner}=require('../chrome-extension/browser-scanner.js')
const {MIN,minuteOf,dayOf,addDays,median,parseBar}=market

class Rules {
 constructor(config, history, date) {
  this.config=config
  this.baselines=new Map()
  this.window=[]
  const days=new Map()
  for(const row of history){
   const d=dayOf(Date.parse(row[0]))
   const bar=parseBar(row,'',d,0)
   if(d>=date||!bar||minuteOf(bar.start)<555||minuteOf(bar.start)>=930)continue
   if(!days.has(d))days.set(d,new Map())
   days.get(d).set(bar.start,bar)
  }
  for(const d of [...days.keys()].sort().slice(-10)){
   this.window=[]
   for(const b of [...days.get(d).values()].sort((a,b)=>a.start-b.start)){
    const group=this.aggregate(b)
    if(!group)continue
    const key=minuteOf(b.start)
    if(!this.baselines.has(key))this.baselines.set(key,[])
    this.baselines.get(key).push(group.v)
    this.advance(group)
   }
  }
  this.window=[]
 }
 aggregate(b){
  const n=this.config.timeframe_minutes
  if((minuteOf(b.start)-555)%n===0)this.window=[]
  this.window.push(b)
  if(this.window.length!==n||b.start-this.window[0].start!==(n-1)*MIN)return
  return {o:this.window[0].o,c:b.c,h:Math.max(...this.window.map(x=>x.h)),l:Math.min(...this.window.map(x=>x.l)),v:this.window.reduce((s,x)=>s+x.v,0)}
 }
 advance(bar){
  for(const key of ['ema_fast','ema_slow']){
   const prev=this[key]??bar.c
   this[key]=prev+(bar.c-prev)*2/(this.config[key]+1)
  }
  this.count=(this.count||0)+1
  this.previous=bar
 }
 observe(d){
  const bar=this.aggregate({start:d.bar,h:d.high,l:d.low,c:d.close,o:d.open,v:d.volume})
  if(!bar)return
  const prev=this.previous
  this.advance(bar)
  if(!prev||this.count<=this.config.ema_slow)return
  const samples=this.baselines.get(minuteOf(d.bar))||[]
  const base=samples.length>=5?median(samples):0
  if(!base||bar.h===bar.l)return
  d.ratio=bar.v/base
  d.ema5=this.ema_fast;d.ema13=this.ema_slow
  const sign=Math.sign(this.ema_fast-this.ema_slow)
  if(!sign||d.ratio<Number(this.config.rvol_threshold)||sign*(bar.c-bar.o)<.3*(bar.h-bar.l))return
  if(this.config.vwap_required&&(!d.vwap||sign*(bar.c-d.vwap)<=0))return
  if(this.config.breakout_required&&sign*(bar.c-(sign>0?prev.h:prev.l))<=0)return
  d.qualified=sign>0?'CE':'PE'
 }
 direction(d){return d.qualified||'NO_SETUP'}
 accept(d){return d.ask_qty>=d.lot&&d.bid_qty>=d.lot}
}
async function run({token,config,date,live,capital,maxLots,fee,slippage,watchlist,tracked:existingTracked},runtime=null){
 const api=new market.UpstoxApi(token)
 const session=await new market.Calendar(api).session(date)
 if(!session)throw Error('Closed')
 const records=await api.master()
 const symbols=runtime?.symbols??(watchlist?new Set(watchlist):null)
 const lines=await market.universe(symbols?records.filter(r=>symbols.has(r.underlying_symbol)):records,date,new market.Calendar(api))
 if(runtime&&lines.length!==runtime.symbols.size)throw Error('Incomplete universe')
 const rules=new Map(),bars=new Map()
 let warmed=0
 if(live){
  for(const info of lines){
   const pending=[]
   rules.set(info.future.key,{
    ready:null,
    observe(d){if(this.ready)this.ready.observe(d);else if(pending.length<400)pending.push({...d})},
    direction(d){return this.ready?this.ready.direction(d):'NO_SETUP'},
    accept(d){return this.ready?this.ready.accept(d):false},
    warm(history){
     const next=new Rules(config,history,date)
     for(const d of pending)next.observe(d)
     pending.length=0
     this.ready=next
    }
   })
  }
 }else for(const info of lines){
  const key=info.future.key
  const history=await api.history(key,'minutes',live?addDays(date,-1):date,addDays(date,-22))
  rules.set(key,new Rules(config,history,date))
  bars.set(key,new Map(history.map(row=>parseBar(row,key,date,0)).filter(Boolean).map(b=>[b.start,b])))
 }
 const send=runtime?.send??(data=>process.stdout.write(JSON.stringify(data)+'\n'))
 if(live){
  const tracked=new Set(existingTracked||[])
  let previousStatus,seenTrackedQuote=false
  const scanner=new BrowserScanner(token,{api,paper:false,morningBrief:false,taken:()=>({}),strategy:i=>rules.get(i.future.key),
   feedEvent:(event,code)=>console.error('WebSocket:',event,typeof code==='string'&&/^[A-Z0-9_]+$/.test(code)?code:''),
   onReady:engine=>{engine.tracked=tracked},
   observeQuote:q=>{if(tracked.has(q.key)){
    if(!seenTrackedQuote){seenTrackedQuote=true;console.error('Receiving tracked position quotes')}
    send(q)
   }},
   record:r=>{if(r.outcome==='ALERT'){
    const q=scanner.engine.lines.get(r.future).quotes.get(r.option)
    if(q?.optionBar&&q.volumeBar===r.bar&&q.ltp>0){tracked.add(q.key);send({...r,q})}
   }},emit:state=>{if(state.status!==previousStatus){previousStatus=state.status;console.error('Feed status:',state.status)}},
   onAuthError:runtime?.reject??(()=>process.exit(1))})
  await scanner.start(null,{lines,session})
  if(!scanner.engine||scanner.day!==date){scanner.stop();throw Error('Scanner unavailable')}
  ;(async()=>{
   for(const info of lines){
    if(!scanner.active)break
    try{
     const history=await api.history(info.future.key,'minutes',addDays(date,-1),addDays(date,-22))
     rules.get(info.future.key).warm(history)
     if(++warmed%25===0||warmed===lines.length)console.error('Indicator warmup',warmed,'of',lines.length)
    }catch(error){
     console.error('Indicator warmup failed',Number.isInteger(error?.status)?'HTTP '+error.status:'internal error')
    }
   }
  })().catch(()=>console.error('Indicator warmup interrupted'))
  return scanner
 }
 const signals=[]
 for(const info of lines){
  const key=info.future.key
  const scanner=new Scanner(info,session,rules.get(key))
  for(let start=session.start;start<session.end;start+=MIN){
   const b=bars.get(key).get(start)
   if(!b)break
   const now=start+MIN
   const d=scanner.candidate({...b,available:now},now,{key,at:now,available:now,price:b.c})
   if(!d.side){if((minuteOf(start)-554)%config.timeframe_minutes===0)scanner.run=null;continue}
   if(d.outcome!=='CANDIDATE'||scanner.run===d.side)continue
   scanner.run=d.side
   signals.push(d)
  }
 }
 if(![...bars.values()].some(m=>m.has(session.start)))throw Error('Unavailable')
 for(const key of new Set(signals.map(s=>s.option))){
  const history=await api.history(key,'minutes',date,date)
  bars.set(key,new Map(history.map(row=>parseBar(row,key,date,0)).filter(Boolean).map(b=>[b.start,b])))
 }
 send(simulate({signals,bars,session,config,capital,maxLots,fee,slippage}))
}
function simulate({signals,bars,session,config,capital,maxLots,fee,slippage}){
 const rows=[],events=[]
 let cash=capital
 for(let now=session.start+MIN;now<=session.end;now+=MIN){
  let changed=false
  for(const t of rows.filter(r=>r.status==='Open')){
   const b=bars.get(t.key).get(now-MIN)
   if(!b||!b.v)continue
   const stop=b.l<=t.stop,target=b.h>=t.target
   if(stop||target||now===session.end){
    t.reason=stop?'Stop':target?'Target':'Session Close'
    t.exit=Math.max(t.tick,(stop?Math.min(t.stop,b.o):target?t.target:b.c)-slippage*t.tick)
    t.fees+=fee;t.status='Closed';t.exited=now
    t.net=+((t.exit-t.entry)*t.quantity-t.fees).toFixed(2)
    cash+=t.exit*t.quantity-fee;changed=true
   }else if(config.exit_style==='trailing')t.stop=Math.max(t.stop,b.c-t.distance)
  }
  for(const s of signals.filter(d=>d.decision===now)){
   const m=bars.get(s.option),prior=m.get(now-MIN),next=m.get(now)
   const t={id:s.option+'-'+now,contract:s.symbol+' '+s.strike+' '+s.side,key:s.option,at:now,rvol:s.ratio,status:'Skipped',reason:'Unavailable or insufficient volume',tick:s.tick,quantity:0,net:0,fees:0}
   rows.push(t);changed=true
   if(!prior||!next||!next.o||prior.v<s.lot||rows.some(r=>r.key===s.option&&r.status==='Open'))continue
   const entry=next.o+slippage*s.tick
   const distance=Math.max(s.tick,Math.ceil(1.5*(prior.h-prior.l)/s.tick)*s.tick)
   const quantity=s.lot*Math.floor(Math.min(maxLots,prior.v/s.lot,(cash-fee)/(entry*s.lot),(capital*config.risk_percent/100-2*fee)/(distance*s.lot)))
   if(quantity<=0||entry<=distance){t.reason='Risk or cash limit';continue}
   cash-=entry*quantity+fee
   const targetDistance=Number.isInteger(config.research_target_ticks)&&config.research_target_ticks>0
    ?config.research_target_ticks*s.tick:2*distance
   Object.assign(t,{entry,quantity,distance,stop:entry-distance,target:entry+targetDistance,status:'Open',fees:fee,reason:''})
  }
  if(changed)events.push({now,cash:+cash.toFixed(2),trades:structuredClone(rows)})
 }
 return {session,events}
}
module.exports={Rules,simulate,run}
if(typeof process!=='undefined'&&process.stdin&&require.main===module){
 const NodeWebSocket=module.require('ws')
 globalThis.WebSocket=class extends NodeWebSocket {
  constructor(url){super(url,{followRedirects:true,headers:{'User-Agent':'MomentumRadar/1.0'}})}
 }
 let input=''
 process.stdin.on('data',part=>input+=part)
 process.stdin.on('end',()=>run(JSON.parse(input)).catch(error=>{
  console.error('Scanner startup failed',Number.isInteger(error?.status)?'HTTP '+error.status:'internal error')
  process.exit(1)
 }))
}
