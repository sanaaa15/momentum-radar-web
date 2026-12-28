// Research only: compare candle-based directional candidates, not tradable alerts.
const {Scanner}=require('../chrome-extension/signal-engine.js')
const market=require('../chrome-extension/market-api.js')
const {Rules}=require('./session.cjs')
const {parseBar,openingProfile,MIN,minuteOf}=market

function compare(input){
 const config={timeframe_minutes:1,ema_fast:5,ema_slow:13,rvol_threshold:1.8,vwap_required:true,breakout_required:true}
 const variants=[
  ['Earlier extension',null],
  ['Current',config],
  ['Faster draft',{...config,ema_fast:3,ema_slow:8,rvol_threshold:1.3}],
 ]
 const totals=Object.fromEntries(variants.map(([name])=>[name,0]))
 let skipped=0
 for(const item of input.items){
  if(!item.prior?.length||!item.current?.length||!(item.tick>0)){skipped++;continue}
  const info={symbol:item.symbol,future:{key:item.key,tick:item.tick},
   options:['CE','PE'].map(side=>({key:'comparison-'+side,side,expiry:item.expiry,strike:1,lot:1,tick:0.05}))}
  for(const [name,settings] of variants){
   const scanner=new Scanner(info,input.session,settings?new Rules(settings,item.prior,input.day):null)
   if(!settings)scanner.profile=openingProfile(item.prior,input.day)
   const map=new Map(item.current.map(row=>parseBar(row,item.key,input.day,0)).filter(Boolean).map(b=>[b.start,b]))
   for(let at=input.session.start;at<input.session.end&&at+MIN<=input.cutoff;at+=MIN){
    const bar=map.get(at)
    if(!bar)break
    const now=at+MIN
    const d=scanner.candidate({...bar,available:now},now,{key:item.key,at:now,available:now,price:bar.c})
    if(!d.side){if((minuteOf(at)-554)%1===0)scanner.run=null;continue}
    if(d.outcome!=='CANDIDATE'||scanner.run===d.side)continue
    scanner.run=d.side
    totals[name]++
   }
  }
 }
 return {totals,instruments:input.items.length,unavailable:skipped}
}
module.exports={compare}
if(require.main===module){let body='';process.stdin.on('data',part=>body+=part);process.stdin.on('end',()=>process.stdout.write(JSON.stringify(compare(JSON.parse(body)))))}
