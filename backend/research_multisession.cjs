// Research only. Reads token via stdin; all estimates stay separate from live accounts.
const fs=require('node:fs')
const zlib=require('node:zlib')
const M=require('../chrome-extension/market-api.js')
const {Scanner}=require('../chrome-extension/signal-engine.js')
const {Rules}=require('./session.cjs')
const WebStrategy=require('../momentum-web/strategy.js')
const {estimatedOptionFee}=require('./research_costs.cjs')
const {MIN,dayOf,addDays,parseBar,openingProfile,UpstoxApi,Calendar,universe}=M

const variants={
 extension:{kind:'legacy'},
 old_web:{kind:'web'},
 current:{kind:'current',ema_fast:5,ema_slow:13,rvol_threshold:1.8},
 smaller_target:{kind:'current',ema_fast:5,ema_slow:13,rvol_threshold:1.8,target_ticks:5},
 faster:{kind:'current',ema_fast:3,ema_slow:8,rvol_threshold:1.3,target_ticks:5},
}
function scan(info,session,history,day,variant){
 const c={timeframe_minutes:1,vwap_required:true,breakout_required:true,...variant}
 const strategy=variant.kind==='current'?new Rules(c,history,day):variant.kind==='web'?new WebStrategy():null
 const scanner=new Scanner(info,session,strategy)
 if(!strategy)scanner.profile=openingProfile(history,day)
 const bars=new Map(history.map(row=>parseBar(row,info.future.key,day,0)).filter(Boolean).map(b=>[b.start,b]))
 const signals=[]
 for(let at=session.start;at<session.end;at+=MIN){
  const bar=bars.get(at)
  if(!bar)break
  const now=at+MIN
  const d=scanner.candidate({...bar,available:now},now,bar.v?{key:bar.key,at:now,available:now,price:bar.c}:null)
  if(d.outcome!=='CANDIDATE'){scanner.run=null;continue}
  if(scanner.run===d.side)continue
  scanner.run=d.side
  signals.push(d)
 }
 return {signals,bars:bars.size,expected:(session.end-session.start)/MIN}
}
function summarize(trades,startCash=100000){
 let equity=startCash,peak=equity,maxDrawdown=0,wins=0,losses=0,fees=0
 for(const t of [...trades].filter(t=>t.state==='closed').sort((a,b)=>a.closed-b.closed||a.symbol.localeCompare(b.symbol))){
  equity+=t.net;peak=Math.max(peak,equity);maxDrawdown=Math.max(maxDrawdown,peak-equity);fees+=t.fees
  if(t.net>0)wins++;else if(t.net<0)losses++
 }
 const skipReasons={}
 for(const trade of trades.filter(t=>t.state==='skipped'))skipReasons[trade.reason]=(skipReasons[trade.reason]||0)+1
 return {closed:trades.filter(t=>t.state==='closed').length,wins,losses,net:+(equity-startCash).toFixed(2),fees:+fees.toFixed(2),
  maxRealizedDrawdown:+maxDrawdown.toFixed(2),unresolved:trades.filter(t=>t.state==='open').length,
  skipped:trades.filter(t=>t.state==='skipped').length,skipReasons}
}
function simulateDay(day,session,signals,futures,options,variant,cash,feeMode='flat'){
 const positions=[],trades=[],marks=[],maxLots=1
 const dayStartCash=cash
 let realizedToday=0
 let unmarkedMinutes=0,peakOpen=0
 const grouped=new Map()
 for(const s of signals){if(!grouped.has(s.decision))grouped.set(s.decision,[]);grouped.get(s.decision).push(s)}
 for(let now=session.start+MIN;now<=session.end;now+=MIN){
  for(const t of positions.filter(x=>x.state==='open')){
   const bar=options.get(t.option)?.get(now-MIN)
   if(!bar)continue
   let price,reason
   if(variant.kind==='legacy'||variant.kind==='web'){
    const future=futures.get(t.future)?.get(now-MIN)
    if(!future)continue
    const sign=t.side==='CE'?1:-1
    if(variant.kind==='web'&&sign*(future.c-t.underlyingEntry)>=1.5*t.atr){
     const nextStop=future.c-sign*t.atr
     if(sign*(nextStop-t.underlyingStop)>0)t.underlyingStop=nextStop
    }
    if(sign*(future.c-t.underlyingStop)<=0)reason='stop'
    else if(sign*(future.c-t.underlyingTarget)>=0)reason='target'
    else if(now>=session.end-15*MIN)reason='session'
    if(reason){
     const next=options.get(t.option)?.get(now)
     if(next?.o>0)price=next.o-t.tick
    }
   }else{
    const stop=bar.l<=t.stop,target=bar.h>=t.target
    if(stop){reason='stop';price=Math.min(bar.o,t.stop)-t.tick}
    else if(target){reason='target';price=t.target-t.tick}
    else if(now>=session.end-15*MIN){
     reason='session'
     const next=options.get(t.option)?.get(now)
     if(next?.o>0)price=next.o-t.tick
    }
   }
   if(reason&&Number.isFinite(price)&&price>0){
    const exitFee=estimatedOptionFee(price*t.quantity,'SELL',feeMode)
    t.exit=price;t.closed=now;t.state='closed';t.reason=reason;t.fees+=exitFee
    t.net=+((price-t.entry)*t.quantity-t.fees).toFixed(2)
    cash+=price*t.quantity-exitFee;realizedToday+=t.net
   }
  }
  for(const s of (grouped.get(now)||[]).sort((a,b)=>a.symbol.localeCompare(b.symbol))){
   const t={symbol:s.symbol,option:s.option,future:s.future,side:s.side,state:'skipped',decision:now,reason:'missing option candle'}
   trades.push(t)
   if(variant.guard&&realizedToday<=-dayStartCash*.02){t.reason='daily realized loss guard';continue}
   if(variant.guard&&positions.some(p=>p.state==='open')){t.reason='one position limit';continue}
   if(variant.minRvol&&!(s.ratio>=variant.minRvol)){t.reason='research volume threshold';continue}
   if(variant.minBody&&!(s.body*(s.side==='CE'?1:-1)>=variant.minBody)){t.reason='research candle strength';continue}
   if(variant.kind==='web'&&!s.strong){t.reason='earlier web confirmation';continue}
   const bars=options.get(s.option),prior=bars?.get(now-MIN),next=bars?.get(now)
   if(!prior||!next||!(next.o>0))continue
   if(!(prior.v>=s.lot)){t.reason='prior volume below one lot';continue}
   if(variant.kind==='web'&&!WebStrategy.liquid(prior,s.lot)){t.reason='earlier web confirmation';continue}
   if(positions.some(p=>p.state==='open'&&p.symbol===s.symbol)){t.reason='position already open';continue}
   const entry=next.o+s.tick
   const stopPrice=variant.stopPct
    ?Math.floor(entry*(1-variant.stopPct)/s.tick+1e-9)*s.tick
    :entry-Math.max(s.tick,Math.ceil(1.5*(prior.h-prior.l)/s.tick-1e-9)*s.tick)
   const distance=entry-stopPrice
   if(!(stopPrice>0)||distance<=0||((variant.kind==='legacy'||variant.kind==='web')&&!(s.atr>0))){t.reason='invalid stop or ATR';continue}
   if(variant.kind==='web'&&entry*s.lot>50000){t.reason='earlier web trade budget';continue}
   const entryFee=estimatedOptionFee(entry*s.lot,'BUY',feeMode)
   const estimatedExitFee=estimatedOptionFee(Math.max(s.tick,entry-distance-s.tick)*s.lot,'SELL',feeMode)
   const budget=(variant.guard?cash*.01:1000)-entryFee-estimatedExitFee
   const qty=s.lot*Math.floor(Math.min(maxLots,prior.v/s.lot,(cash-entryFee)/(entry*s.lot),budget/((distance+2*s.tick)*s.lot)))
   if(qty<=0){t.reason='one lot exceeds cash or risk budget';continue}
   const targetPrice=variant.targetPct
    ?Math.ceil(entry*(1+variant.targetPct)/s.tick-1e-9)*s.tick
    :entry+(variant.target_ticks?variant.target_ticks*s.tick:2*distance)
   const targetDistance=targetPrice-entry
   const targetExitFee=estimatedOptionFee(Math.max(s.tick,entry+targetDistance-s.tick)*qty,'SELL',feeMode)
   if(variant.rewardToFee&&((targetDistance-s.tick)*qty)<variant.rewardToFee*(entryFee+targetExitFee)){
    t.reason='target reward below estimated costs';continue
   }
   const sign=s.side==='CE'?1:-1
   Object.assign(t,{state:'open',reason:null,entry,quantity:qty,tick:s.tick,fees:entryFee,stop:stopPrice,
    target:targetPrice,
    underlyingEntry:s.close,underlyingStop:s.close-sign*1.5*s.atr,underlyingTarget:s.close+sign*3*s.atr,atr:s.atr})
   cash-=entry*qty+entryFee;positions.push(t)
   peakOpen=Math.max(peakOpen,positions.filter(p=>p.state==='open').length)
  }
  let equity=cash,complete=true
  for(const t of positions.filter(x=>x.state==='open')){
   const bar=t.decision<now?options.get(t.option)?.get(now-MIN):null
   if(!bar||!(bar.c>0)){complete=false;continue}
   const mark=Math.max(t.tick,bar.c-t.tick)*t.quantity
   equity+=mark-estimatedOptionFee(mark,'SELL',feeMode)
  }
  if(complete)marks.push({at:now,equity})
  else unmarkedMinutes++
 }
 return {trades,cash,marks,unmarkedMinutes,peakOpen}
}
async function acquire(token,output,batchLimit=800){
 if(!Number.isInteger(batchLimit)||batchLimit<1||batchLimit>800)throw Error('Invalid batch limit')
 fs.mkdirSync(output,{recursive:true})
 const api=new UpstoxApi(token),load=name=>JSON.parse(zlib.gunzipSync(fs.readFileSync(output+'/'+name)))
 const save=(name,value)=>{
  const target=output+'/'+name,temp=target+'.tmp'
  fs.writeFileSync(temp,zlib.gzipSync(JSON.stringify(value)))
  fs.renameSync(temp,target)
 }
 let prepared
 if(fs.existsSync(output+'/scan-checkpoint.json.gz'))prepared=load('scan-checkpoint.json.gz')
 else{
  let days,histories
  if(fs.existsSync(output+'/futures-checkpoint.json.gz'))({days,histories}=load('futures-checkpoint.json.gz'))
  else{
   const calendar=new Calendar(api),today=dayOf(Date.now());days=[]
   for(let i=1;i<=18&&days.length<4;i++){
    const day=addDays(today,-i),session=await calendar.session(day)
    if(session)days.push({day,session})
   }
   if(days.length<4)throw Error('Fewer than four exchange sessions available')
   days.reverse()
   const master=await api.master()
   for(const d of days){d.lines=await universe(master,d.day,calendar);console.error('Session',d.day,'instruments',d.lines.length)}
   const all=new Set(days.flatMap(d=>d.lines.map(line=>line.future.key)))
   const newest=days.at(-1).day,oldest=addDays(days[0].day,-22);histories={}
   let done=0
   for(const key of all){
    try{histories[key]=await api.history(key,'minutes',newest,oldest)}
    catch(e){histories[key]=null;if([401,403,429].includes(e.status))throw e}
    if(++done%25===0||done===all.size)console.error('Futures history',done,'of',all.size)
   }
   save('futures-checkpoint.json.gz',{days,histories})
  }
  const scans={},optionRequests=new Set(),coverage={}
  for(const d of days){
   scans[d.day]={};coverage[d.day]={instruments:d.lines.length,missingFutures:0,incompleteFutures:0}
   for(const name of Object.keys(variants))scans[d.day][name]=[]
   for(const line of d.lines){
    const history=histories[line.future.key]
    if(!history?.length){coverage[d.day].missingFutures++;continue}
    let coverageCount
    for(const [name,variant] of Object.entries(variants)){
     if(name==='smaller_target')continue
     const result=scan(line,d.session,history,d.day,variant)
     coverageCount=result
     scans[d.day][name].push(...result.signals)
     for(const s of result.signals)if(name!=='old_web'||s.strong)optionRequests.add(s.option)
    }
    if(coverageCount.bars<coverageCount.expected)coverage[d.day].incompleteFutures++
   }
   scans[d.day].smaller_target=scans[d.day].current
   console.error('Candidate scan completed for',d.day)
  }
  prepared={days:days.map(({day,session})=>({day,session})),histories,scans,coverage,optionKeys:[...optionRequests]}
  save('scan-checkpoint.json.gz',prepared)
 }
 const {days,histories,scans,coverage}=prepared
 const needed=new Set()
 for(const {day} of days)for(const [name,signals] of Object.entries(scans[day]))
  for(const s of signals)if(name!=='old_web'||s.strong)needed.add(s.option)
 const optionKeys=[...needed]
 console.error('Unique option contracts',optionKeys.length)
 const optionRaw=fs.existsSync(output+'/options-checkpoint.json.gz')?load('options-checkpoint.json.gz'):{}
 let done=0,paused=false
 for(const key of optionKeys){
  if(Object.hasOwn(optionRaw,key))continue
  if(done>=batchLimit){paused=true;break}
  try{optionRaw[key]=await api.history(key,'minutes',days.at(-1).day,days[0].day)}
  catch(e){
   if([401,403,429].includes(e.status)){save('options-checkpoint.json.gz',optionRaw);throw e}
   optionRaw[key]=null
  }
  if(++done%50===0){save('options-checkpoint.json.gz',optionRaw);console.error('Option histories',Object.keys(optionRaw).length,'of',optionKeys.length)}
 }
 save('options-checkpoint.json.gz',optionRaw)
 if(paused)return {partial:true,downloaded:Object.keys(optionRaw).length,total:optionKeys.length}
 return {days,histories,scans,optionRaw,coverage}
}
function analyze(data,{riskStudy=false,feeMode='flat',only=null}={}){
 const results={}
 const available=riskStudy?{...variants,
  guarded_current:{...variants.current,guard:true},
  guarded_faster:{...variants.faster,guard:true},
  guarded_web:{...variants.old_web,guard:true},
  quality_current:{...variants.current,guard:true,minRvol:2.5,minBody:.5},
  quality_faster:{...variants.faster,guard:true,minRvol:2.5,minBody:.5,rewardToFee:2},
  percent_2_5:{...variants.current,stopPct:.02,targetPct:.05},
  percent_2_10:{...variants.current,stopPct:.02,targetPct:.10},
  guarded_percent_2_5:{...variants.current,guard:true,stopPct:.02,targetPct:.05},
  guarded_percent_2_10:{...variants.current,guard:true,stopPct:.02,targetPct:.10}}:variants
 const selected=only?Object.fromEntries(Object.entries(available).filter(([name])=>only.includes(name))):available
 const aliases={smaller_target:'current',guarded_current:'current',guarded_faster:'faster',guarded_web:'old_web',
  quality_current:'current',quality_faster:'faster',percent_2_5:'current',percent_2_10:'current',
  guarded_percent_2_5:'current',guarded_percent_2_10:'current'}
 for(const [name,variant] of Object.entries(selected)){
  let cash=100000;const trades=[],daily=[];let missingOptions=0,candidates=0
  let markPeak=100000,markDrawdown=0,unmarkedMinutes=0,priorUnresolved=false,peakOpen=0
  for(const {day,session} of data.days){
   const futures=new Map()
   const daySignals=data.scans[day][name]||(aliases[name]?data.scans[day][aliases[name]]:[])
   for(const s of daySignals){
    if(!futures.has(s.future)){
     const bars=(data.histories[s.future]||[]).map(row=>parseBar(row,s.future,day,0)).filter(Boolean)
     futures.set(s.future,new Map(bars.map(b=>[b.start,b])))
    }
   }
   const options=new Map(),signals=daySignals
   for(const s of signals){
    if(variant.kind==='web'&&!s.strong)continue
    if(options.has(s.option))continue
    const raw=data.optionRaw[s.option]
    const bars=(raw||[]).map(row=>parseBar(row,s.option,day,0)).filter(Boolean)
    if(!bars.length)missingOptions++
    options.set(s.option,new Map(bars.map(b=>[b.start,b])))
   }
   candidates+=signals.length
   const result=simulateDay(day,session,signals,futures,options,variant,cash,feeMode)
   peakOpen=Math.max(peakOpen,result.peakOpen)
   daily.push({day,...summarize(result.trades)})
   if(!priorUnresolved)for(const mark of result.marks){
    markPeak=Math.max(markPeak,mark.equity)
    markDrawdown=Math.max(markDrawdown,markPeak-mark.equity)
   }
   unmarkedMinutes+=result.unmarkedMinutes
   if(result.trades.some(t=>t.state==='open'))priorUnresolved=true
   cash=result.cash;trades.push(...result.trades)
  }
  results[name]={candidates,missingOptionSessions:missingOptions,...summarize(trades),
   sampledCloseDrawdown:priorUnresolved?null:+markDrawdown.toFixed(2),unmarkedMinutes,peakOpen,daily,
   auditSamples:trades.filter(t=>t.state==='closed').slice(0,3)}
 }
 return {sessions:data.days.map(x=>x.day),coverage:data.coverage,results}
}
module.exports={scan,simulateDay,summarize,analyze,acquire}
if(require.main===module){
 let input='';process.stdin.on('data',d=>input+=d)
 process.stdin.on('end',async()=>{
  try{
   const {token,output,batchLimit}=JSON.parse(input)
   const data=await acquire(token,output,batchLimit)
   if(data.partial){console.log(JSON.stringify(data));return}
   fs.mkdirSync(output,{recursive:true})
   fs.writeFileSync(output+'/dataset.json.gz',zlib.gzipSync(JSON.stringify(data)))
   const summary=analyze(data)
   fs.writeFileSync(output+'/summary.json',JSON.stringify(summary,null,2))
   console.log(JSON.stringify(summary,null,2))
  }catch(e){console.error('Research run failed',Number.isInteger(e?.status)?'HTTP '+e.status:
   e?.message==='Option request budget exceeded; futures checkpoint retained'?e.message:'data or runtime error');process.exitCode=1}
 })
}
