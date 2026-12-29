(() => {
  const MIN=60000, DAY=86400000, IST=19800000
  const dayOf=ms=>new Date(ms+IST).toISOString().slice(0,10)
  const dayStart=day=>Date.parse(day+'T00:00:00+05:30')
  const addDays=(day,n)=>dayOf(dayStart(day)+n*DAY)
  const minuteOf=ms=>Math.floor(((ms+IST)%DAY+DAY)%DAY/MIN)
  const finite=value=>typeof value==='number'&&Number.isFinite(value)
  const median=values=>{
    const sorted=[...values].sort((a,b)=>a-b),i=Math.floor(sorted.length/2)
    return sorted.length%2?sorted[i]:(sorted[i-1]+sorted[i])/2
  }
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const keyPath=key=>encodeURIComponent(key)

  class BrokerError extends Error{
    constructor(status=0){super('Market data request failed');this.status=status}
  }
  class UpstoxApi{
    #token
    constructor(token,fetcher=globalThis.fetch.bind(globalThis)){
      this.#token=token
      this.fetcher=fetcher
      this.nextRequest=0
    }
    async get(path){
      const now=Date.now(),slot=Math.max(now,this.nextRequest)
      this.nextRequest=slot+340
      if(slot>now)await delay(slot-now)
      const response=await this.fetcher('https://api.upstox.com/'+path,{
        method:'GET',headers:{Authorization:'Bearer '+this.#token,Accept:'application/json'},
        credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)})
      if(!response.ok)throw new BrokerError(response.status)
      const result=await response.json()
      if(result.status!=='success'||result.data===undefined)throw new BrokerError()
      return result.data
    }
    async authorize(){
      const result=await this.get('v3/feed/market-data-feed/authorize')
      const url=new URL(result.authorized_redirect_uri)
      if(url.protocol!=='wss:'||!url.hostname.endsWith('.upstox.com')||url.username||url.password)throw new BrokerError()
      return url.href
    }
    async master(fallback=false){
      const url=fallback?'./nse-contracts.json.gz':'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz'
      const response=await this.fetcher(url,{
        credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(25000)})
      if(!response.ok)throw new BrokerError(response.status)
      if(fallback&&response.headers.get('content-type')?.includes('text/html'))throw new BrokerError()
      const raw=new Uint8Array(await response.arrayBuffer())
      if(raw.length>40*1024*1024)throw new BrokerError()
      const text=raw[0]===0x1f&&raw[1]===0x8b?
        await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).text():
        new TextDecoder().decode(raw)
      const records=JSON.parse(text)
      if(!Array.isArray(records)||!records.length)throw new BrokerError()
      return records
    }
    async webMaster(){
      try{return await this.master()}
      catch{return this.master(true)}
    }
    calendar(day){return this.get('v2/market/timings/'+day)}
    intraday(key){return this.get('v3/historical-candle/intraday/'+keyPath(key)+'/minutes/1').then(d=>d.candles)}
    optionGreeks(keys){
      if(!Array.isArray(keys)||!keys.length||keys.length>50)throw new TypeError('Expected 1–50 option keys')
      return this.get('v3/market-quote/option-greek?instrument_key='+keys.map(keyPath).join(','))
    }
    history(key,unit,to,from){
      return this.get('v3/historical-candle/'+keyPath(key)+'/'+unit+'/1/'+to+'/'+from).then(d=>d.candles)
    }
  }

  function parseSession(rows,day){
    if(!Array.isArray(rows))throw Error('Calendar unavailable')
    const nfo=rows.filter(row=>row.exchange==='NFO')
    if(!nfo.length)return null
    if(nfo.length!==1)throw Error('Ambiguous calendar')
    const {start_time:start,end_time:end}=nfo[0]
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start%MIN||end%MIN||
      start>=end||dayOf(start)!==day||dayOf(end)!==day)throw Error('Invalid calendar')
    return {start,end}
  }
  class Calendar{
    constructor(api){this.api=api;this.days=new Map()}
    session(day){
      if(!this.days.has(day))this.days.set(day,this.api.calendar(day).then(data=>parseSession(data,day))
        .catch(error=>{this.days.delete(day);throw error}))
      return this.days.get(day)
    }
    async previous(day){
      const result=[]
      for(let i=1;i<=14&&result.length<2;i++){
        const prior=addDays(day,-i)
        if(await this.session(prior))result.push(prior)
      }
      if(result.length!==2)throw Error('Previous sessions unavailable')
      return result
    }
  }

  async function pinFuture(futures,day,calendar){
    const chain=futures.filter(f=>f.expiry>=day).sort((a,b)=>a.expiry.localeCompare(b.expiry))
    if(!chain.length||!await calendar.session(day))return null
    let count=0
    for(let date=day;date<=chain[0].expiry;date=addDays(date,1)){
      const session=await calendar.session(date)
      if(date===chain[0].expiry&&!session)return null
      if(session&&++count>5)return chain[0]
    }
    return chain.find(f=>f.expiry>chain[0].expiry)||null
  }
  async function universe(records,day,calendar){
    const futures=new Map(),options=new Map()
    for(const r of records){
      const side=r.instrument_type
      if(r.segment!=='NSE_FO'||r.underlying_type!=='EQUITY'||!['FUT','CE','PE'].includes(side)||
        !finite(r.expiry)||!/^NSE_FO\|\d+$/.test(r.instrument_key||'')||
        typeof r.underlying_symbol!=='string')continue
      const expiry=dayOf(r.expiry),tick=(r.tick_size||0)/100
      if(expiry<day||!finite(tick)||tick<=0)continue
      const contract={key:r.instrument_key,expiry,tick,side,lot:r.lot_size,
        strike:side==='FUT'?0:r.strike_price,equity:r.underlying_key}
      if(side!=='FUT'&&(!finite(contract.strike)||contract.strike<=0||!Number.isSafeInteger(contract.lot)||contract.lot<=0))continue
      const group=side==='FUT'?futures:options
      if(!group.has(r.underlying_symbol))group.set(r.underlying_symbol,[])
      group.get(r.underlying_symbol).push(contract)
    }
    const result=[]
    for(const [symbol,chain] of futures){
      const future=await pinFuture(chain,day,calendar)
      if(!future)continue
      const book=options.get(symbol)||[]
      const expiry=book.reduce((best,o)=>!best||o.expiry<best?o.expiry:best,null)
      result.push({symbol,future,options:book.filter(o=>o.expiry===expiry)})
    }
    return result
  }

  function parseBar(raw,key,day,available){
    if(!Array.isArray(raw)||raw.length<6||typeof raw[0]!=='string'||!/[+-]\d\d:\d\d$|Z$/.test(raw[0]))return null
    const start=Date.parse(raw[0]),[o,h,l,c,v]=raw.slice(1,6)
    if(!Number.isSafeInteger(start)||start%MIN||dayOf(start)!==day||
      ![o,h,l,c].every(finite)||!(0<l&&l<=Math.min(o,c)&&Math.max(o,c)<=h)||
      !Number.isSafeInteger(v)||v<0)return null
    return {key,start,o,h,l,c,v,available}
  }

  function openingProfile(raw,day){
    const sessions=new Map()
    for(const row of raw||[]){
      const at=Date.parse(row[0])
      if(!Number.isSafeInteger(at)||dayOf(at)>=day)continue
      const date=dayOf(at),slot=minuteOf(at),bar=parseBar(row,'',date,0)
      if(!bar||bar.v<=0||slot<555||slot>=930)continue
      if(!sessions.has(date))sessions.set(date,new Map())
      sessions.get(date).set(slot,bar)
    }
    const dates=[...sessions.keys()].sort()
    const sample=dates.filter(date=>[...sessions.get(date).keys()].some(slot=>slot<569)).slice(-10)
    if(sample.length<6||sample.at(-1)!==dates.at(-1)||dayStart(day)-dayStart(sample.at(-1))>7*DAY)return null
    const typical={},volumeByMinute={}
    for(let slot=555;slot<569;slot++){
      const volumes=sample.map(date=>sessions.get(date).get(slot)?.v).filter(finite)
      if(volumes.length>=5)typical[slot]=median(volumes)
    }
    for(let slot=555;slot<930;slot++){
      const volumes=sample.map(date=>sessions.get(date).get(slot)?.v).filter(finite)
      if(volumes.length===10)volumeByMinute[slot]=volumes.reduce((sum,v)=>sum+v,0)/volumes.length
    }
    const last=sessions.get(sample.at(-1)),tail=[...last.keys()].filter(slot=>slot>=870).sort((a,b)=>a-b)
    if(!Object.keys(typical).length||tail.length<30||tail.at(-1)<925)return null
    const bars=[...last.values()].sort((a,b)=>a.start-b.start)
    const previousHigh=Math.max(...bars.map(b=>b.h)),previousLow=Math.min(...bars.map(b=>b.l))
    const five=[]
    for(let i=0;i+4<bars.length;i+=5){
      const group=bars.slice(i,i+5)
      if(group.length===5&&group.every((b,j)=>j===0||b.start===group[j-1].start+MIN))
        five.push({h:Math.max(...group.map(b=>b.h)),l:Math.min(...group.map(b=>b.l)),c:group.at(-1).c})
    }
    const ranges=[]
    for(let i=1;i<five.length;i++)ranges.push(Math.max(five[i].h-five[i].l,
      Math.abs(five[i].h-five[i-1].c),Math.abs(five[i].l-five[i-1].c)))
    const prevAtr5m=ranges.length>=14?ranges.slice(-14).reduce((a,b)=>a+b,0)/14:null
    return {typical,volumeByMinute,previousHigh,previousLow,prevAtr5m,
      seed:tail.slice(-30).map(slot=>{const b=last.get(slot);return [b.h,b.l,b.c]})}
  }
  function dailyMove(raw,previous,before){
    const candles=new Map()
    for(const row of raw||[]){
      const at=Date.parse(row[0]),close=row[4],volume=row[5]
      if(Number.isSafeInteger(at)&&dayOf(at)<=previous&&finite(close)&&close>0&&finite(volume)&&volume>0){
        candles.set(dayOf(at),{close,volume})
      }
    }
    if(!candles.has(previous)||!candles.has(before))return null
    const current=candles.get(previous)
    const prior=[...candles.keys()].filter(day=>day<previous).sort().slice(-10).map(day=>candles.get(day).volume)
    return {change:100*(current.close/candles.get(before).close-1),
      volumeRatio:prior.length>=5?current.volume/median(prior):null}
  }

  globalThis.RadarMarket={MIN,DAY,IST,dayOf,dayStart,addDays,minuteOf,finite,delay,median,
    UpstoxApi,BrokerError,Calendar,parseSession,pinFuture,universe,parseBar,openingProfile,dailyMove}
  if(typeof module!=='undefined')module.exports=globalThis.RadarMarket
})()
