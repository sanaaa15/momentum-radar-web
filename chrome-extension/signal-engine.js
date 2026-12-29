(() => {
  const M=globalThis.RadarMarket||(typeof require==='function'?require('./market-api.js'):null)
  const {MIN,dayOf,minuteOf,dayStart,finite}=M
  const MIN_VOLUME=5, BAR_AGE=5000, QUOTE_AGE=2000, LATENCY=250
  const near=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b))
  const integer=n=>Number.isSafeInteger(n)
  const fresh=(item,key,now,age=QUOTE_AGE)=>item&&item.key===key&&integer(item.at)&&
    integer(item.available)&&now-age<=item.at&&item.at<=item.available&&item.available<=now
  const freshTrade=(trade,key,now)=>fresh(trade,key,now)&&finite(trade.price)&&trade.price>0
  const validBook=q=>q&&finite(q.bid)&&finite(q.ask)&&0<q.bid&&q.bid<=q.ask
  const validBar=b=>[b.o,b.h,b.l,b.c].every(finite)&&0<b.l&&b.l<=Math.min(b.o,b.c)&&
    Math.max(b.o,b.c)<=b.h&&integer(b.v)&&b.v>=0
  const publicId=row=>[row.symbol,row.side,row.at].join('-')

  class Indicators{
    constructor(){
      this.n=this.pv=this.volume=this.trSum=0
      this.prev=this.fast=this.slow=this.atr=null
      this.volumes=[]
    }
    add(b){
      const baselineBars=this.volumes.length
      const base=baselineBars>=14?this.volumes.reduce((sum,v)=>sum+v,0)/baselineBars:null
      this.volumes.push(b.v)
      if(this.volumes.length>15)this.volumes.shift()
      const width=b.h-b.l
      const tr=this.n?Math.max(width,Math.abs(b.h-this.prev),Math.abs(b.l-this.prev)):width
      this.n++
      if(this.n<=14){
        this.trSum+=tr
        if(this.n===14)this.atr=this.trSum/14
      }else this.atr=(13*this.atr+tr)/14
      this.fast=this.fast===null?b.c:this.fast+(b.c-this.fast)/3
      this.slow=this.slow===null?b.c:this.slow+(b.c-this.slow)/7
      this.volume+=b.v
      this.pv+=(b.h+b.l+b.c)/3*b.v
      const change=this.prev===null?null:b.c-this.prev
      this.prev=b.c
      return {bars:this.n,ema5:this.fast,ema13:this.slow,atr:this.atr,
        vwap:this.volume?this.pv/this.volume:null,change,body:width?(b.c-b.o)/width:null,
        range:width,baseline:base,baseline_bars:baselineBars,ratio:base?b.v/base:null}
    }
  }

  function direction(d,tick){
    if(!finite(tick)||tick<=0)return 'NO_TICK'
    if(d.vwap===null)return 'ZERO_VOLUME'
    if(d.bars<15&&d.baseline_kind!=='opening')return 'WARMUP'
    if(!d.baseline)return 'ZERO_BASELINE'
    if(d.ratio<MIN_VOLUME)return 'LOW_VOLUME'
    if(!d.range||(d.range<2*tick&&!near(d.range,2*tick)))return 'SMALL_RANGE'
    const diff=d.ema5-d.ema13
    if(!diff)return 'EMA_EQUAL'
    const sign=diff>0?1:-1
    if(sign*(d.close-d.vwap)<=0)return 'VWAP'
    if(sign*d.change<=0)return 'MOVEMENT'
    if(sign*d.body<.30&&!near(sign*d.body,.30))return 'BODY'
    return sign>0?'CE':'PE'
  }
  class DualRegimeStrategy{
    constructor(profile=null,{paperCash=500000}={}){this.profile=profile;this.paperCash=paperCash;this.bars=[];this.volumes=[]}
    observe(d){
      d.previous20Volume=this.volumes.length>=20?this.volumes.slice(-20).reduce((a,b)=>a+b,0)/20:null
      this.bars.push({start:d.bar,high:d.high,low:d.low,close:d.close,volume:d.volume})
      if(this.bars.length>30)this.bars.shift()
      this.volumes.push(d.volume);if(this.volumes.length>20)this.volumes.shift()
    }
    direction(d){
      const p=this.profile,slot=minuteOf(d.bar),at=minuteOf(d.decision)
      if(!p)return 'NO_PRIOR_PROFILE'
      if(at>=556&&at<565){
        if(!finite(p.previousHigh)||!finite(p.previousLow)||!finite(p.prevAtr5m)||p.prevAtr5m<=0)return 'NO_OPENING_BASELINE'
        const strength=d.range?(d.close-d.low)/d.range:0,base=p.volumeByMinute?.[slot]
        if(!finite(base)||base<=0)return 'NO_HISTORICAL_VOLUME'
        const up=d.close>p.previousHigh&&strength>=.70&&d.volume>=1.5*base
        const down=d.close<p.previousLow&&strength<=.30&&d.volume>=1.5*base
        if(up||down){Object.assign(d,{regime:'OPENING',riskDistance:.5*p.prevAtr5m,timeStop:8,maxSpread:.025,
          baseline:base,ratio:d.volume/base,baseline_bars:0,baseline_kind:'opening'});return up?'CE':'PE'}
        return 'OPENING_RULES'
      }
      if(at<565||at>=885)return 'OUTSIDE_ENTRY_WINDOW'
      const prior=this.bars.filter(b=>b.start<d.bar).slice(-5)
      if(prior.length<5)return 'BREAKOUT_WARMUP'
      let base=p.volumeByMinute?.[slot]
      if(at>=586&&finite(d.previous20Volume))base=d.previous20Volume
      if(!finite(base)||base<=0)return 'NO_HISTORICAL_VOLUME'
      if(d.volume<1.8*base)return 'LOW_VOLUME'
      if(!finite(d.atr)||d.atr<=0||Math.abs(d.close-d.vwap)>2*d.atr)return 'VWAP_CHASE'
      const up=d.ema5>d.ema13&&d.close>d.vwap&&d.close>Math.max(...prior.map(b=>b.high))
      const down=d.ema5<d.ema13&&d.close<d.vwap&&d.close<Math.min(...prior.map(b=>b.low))
      if(up||down){Object.assign(d,{regime:'INTRADAY',riskDistance:d.atr,timeStop:15,maxSpread:.012,
        baseline:base,ratio:d.volume/base,baseline_bars:at>=586&&finite(d.previous20Volume)?20:0,
        baseline_kind:at>=586&&finite(d.previous20Volume)?'rolling':'historical'});return up?'CE':'PE'}
      return 'INTRADAY_RULES'
    }
  }
  function atm(options,side,price,day){
    let best=null
    for(const o of options){
      if(o.side!==side||o.expiry<day)continue
      if(!best||o.expiry<best.expiry||(o.expiry===best.expiry&&
        (Math.abs(o.strike-price)<Math.abs(best.strike-price)||
        (near(Math.abs(o.strike-price),Math.abs(best.strike-price))&&o.strike<best.strike))))best=o
    }
    return best
  }
  function entryUntil(session,option,now){
    let limit=session.end-30*MIN
    if(option.expiry===dayOf(now))limit=Math.min(limit,session.end-60*MIN+1,dayStart(option.expiry)+870*MIN+1)
    return limit
  }
  function quoteError(q,key,now,d){
    if(!q||q.key!==key)return 'NO_QUOTE'
    Object.assign(d,{quote_at:q.at,quote_available:q.available,bid:q.bid,ask:q.ask,
      bid_qty:q.bidQty??null,ask_qty:q.askQty??null})
    if(!fresh(q,key,now))return 'STALE_QUOTE'
    if(!validBook(q))return 'INVALID_QUOTE'
    d.spread=2*(q.ask-q.bid)/(q.ask+q.bid)
    if(d.spread>.02&&!near(d.spread,.02))return 'WIDE_SPREAD'
    return null
  }
  class Scanner{
    constructor({symbol,future,options},session,strategy=null){
      Object.assign(this,{symbol,future,options,session})
      this.strategy=strategy
      this.expected=session.start
      this.run=null
      this.ind=new Indicators()
      this.openingInd=null
      this.openingBars=[]
      this.profile=null
      this.last=0
    }
    openingMetrics(b){
      this.openingBars.push(b)
      let metrics
      if(!this.openingInd){
        if(!this.profile?.seed||this.profile.seed.length<14)return {}
        this.openingInd=new Indicators()
        for(const [h,l,c] of this.profile.seed)this.openingInd.add({o:c,h,l,c,v:0})
        for(const prior of this.openingBars)metrics=this.openingInd.add(prior)
      }else metrics=this.openingInd.add(b)
      const base=this.profile?.typical[minuteOf(b.start)]
      if(!finite(base)||base<=0)return {}
      return {baseline:base,ratio:b.v/base,baseline_bars:0,baseline_kind:'opening',
        ema5:metrics.ema5,ema13:metrics.ema13,atr:metrics.atr,change:metrics.change}
    }
    candidate(b,now,trade,seed=false){
      const d={symbol:this.symbol,future:this.future.key,bar:b.start,received:b.available,
        decision:now,close:b.c,volume:b.v,outcome:'REJECT'}
      const reject=(reason,reset=true)=>{
        if(reset)this.run=null
        return {...d,reason}
      }
      if(b.key!==this.future.key)return reject('WRONG_FUTURE',false)
      if(![b.start,b.available,now].every(integer)||b.start%MIN)return reject('INVALID_TIME',false)
      const end=b.start+MIN
      if(b.start<this.session.start||b.start>=this.session.end)return reject('OUTSIDE_SESSION',false)
      if(b.start!==this.expected)return reject(b.start<this.expected?'OUT_OF_ORDER':'GAP',false)
      if(now<end||b.available<end)return reject('INCOMPLETE',false)
      if(b.available>now||now<this.last||b.available<this.last)return reject('NOT_AVAILABLE',false)
      if(!validBar(b))return reject('INVALID_BAR',false)
      this.last=now;this.expected=end
      Object.assign(d,this.ind.add(b),{delay_ms:now-end,trade_at:trade?.at??null,trade_available:trade?.available??null})
      if(this.strategy){
        d.high=b.h;d.low=b.l
        d.closeStrength=d.range?((d.ema5>d.ema13?b.c-b.l:b.h-b.c)/d.range):0
        this.strategy.observe(d)
      }
      else if(d.bars<15)Object.assign(d,this.openingMetrics(b))
      if(seed)return reject('HISTORY_ONLY')
      if(now-end>BAR_AGE)return reject('LATE_BAR')
      if(!trade)return reject('NO_TRADE')
      if(!freshTrade(trade,b.key,now))return reject('STALE_TRADE')
      Object.assign(d,{price:trade.price,trade_age_ms:now-trade.at})
      if(now>=this.session.end-30*MIN)return reject('CLOSING_WINDOW')
      const side=this.strategy?this.strategy.direction(d,this.future.tick):direction(d,this.future.tick)
      if(!['CE','PE'].includes(side))return reject(side)
      d.side=side
      const option=atm(this.options,side,trade.price,dayOf(now))
      if(!option)return reject('NO_OPTION')
      Object.assign(d,{option:option.key,strike:option.strike,expiry:option.expiry,lot:option.lot,tick:option.tick})
      if(!finite(option.tick)||option.tick<=0||!finite(option.strike)||option.strike<=0||
        !integer(option.lot)||option.lot<=0)return reject('OPTION_METADATA')
      d.end=this.session.end
      d.entry_until=entryUntil(this.session,option,now)
      if(now>=d.entry_until)return reject('EXPIRY_WINDOW')
      return {...d,outcome:'CANDIDATE'}
    }
    evaluate(b,now,trade,quotes,seed=false){
      let d=this.candidate(b,now,trade,seed)
      if(d.outcome!=='CANDIDATE')return d
      const reject=reason=>{
        this.run=null
        return {...d,outcome:'REJECT',reason}
      }
      const error=quoteError(quotes.get(d.option),d.option,now,d)
      if(error)return reject(error)
      const selectedQuote=quotes.get(d.option)
      if(this.strategy){
        if(!finite(selectedQuote.delta)||Math.abs(selectedQuote.delta)<.45||Math.abs(selectedQuote.delta)>.60)
          return reject('DELTA_UNAVAILABLE_OR_OUT_OF_RANGE')
        if(!finite(d.bid_qty)||!finite(d.ask_qty)||d.bid_qty<2*d.lot||d.ask_qty<2*d.lot)return reject('OPTION_LIQUIDITY')
        if(d.spread>(d.maxSpread||.012)&&!near(d.spread,d.maxSpread||.012))return reject('WIDE_SPREAD')
        d.delta=selectedQuote.delta;d.optionRisk=d.riskDistance*Math.abs(d.delta)
        if(!finite(d.optionRisk)||d.optionRisk<=0)return reject('INVALID_RISK_DISTANCE')
        d.paperCash=this.strategy.paperCash
        d.estimatedCosts=40+selectedQuote.ask*d.lot*.003
        const estimatedSlippage=2*d.tick*d.lot
        if(!finite(d.paperCash)||d.paperCash<=0||d.optionRisk*d.lot+d.estimatedCosts+estimatedSlippage>d.paperCash*.01)
          return reject('RISK_EXCEEDS_1_PERCENT_PAPER_CASH')
      }
      if(this.strategy){
        const quote=quotes.get(d.option)
        d.optionBar=quote.volumeBar===d.bar?quote.optionBar:null
      }
      if(this.run===d.side)return {...d,outcome:'SUPPRESSED',reason:'SAME_RUN'}
      this.run=d.side
      return {...d,outcome:'ALERT',reason:'QUALIFIED'}
    }
  }

  class Paper{
    constructor(signal){
      this.sign=signal.side==='CE'?1:-1
      this.row={}
      for(const field of ['symbol','future','option','decision','side','end','entry_until','lot','atr','optionRisk','riskDistance','regime','timeStop','delta','tick'])this.row[field]=signal[field]
      this.row.state='PENDING'
      this.last=this.request=signal.decision
      this.lastExitBar=-1
    }
    fill(now,price,underlying){
      const r=this.row
      const slip=r.tick||0
      const enhanced=finite(r.optionRisk)&&r.optionRisk>0
      Object.assign(r,{state:'OPEN',entry:price+slip,filled:now,underlying,quantity:r.lot,
        entrySlippage:slip,exitSlippage:slip,
        stop:enhanced?price+slip-r.optionRisk:underlying-this.sign*1.5*r.atr,
        target:enhanced?price+slip+2*r.optionRisk:underlying+this.sign*3*r.atr,
        estimatedCosts:enhanced?40+(price+slip)*r.lot*.0015:0})
    }
    settle(now,price){
      const r=this.row
      const quantity=r.quantity??r.lot,exit=price-(r.exitSlippage||r.tick||0)
      const costs=40+(r.entry+exit)*quantity*.0015
      Object.assign(r,{state:'CLOSED',exit,exited:now,estimatedCosts:costs,
        gross:(exit-r.entry)*quantity,net:Math.round(((exit-r.entry)*quantity-costs)*100)/100})
    }
    step(now,{quote,trade,completed}={}){
      const r=this.row
      if(now<this.last||!['PENDING','OPEN','EXIT'].includes(r.state))return null
      this.last=now
      if(r.state==='PENDING'&&now>=r.entry_until){
        Object.assign(r,{state:'REJECTED',reason:'NO_ENTRY_ASK'});return {...r}
      }
      if(now>r.end){
        Object.assign(r,{state:'UNRESOLVED',reason:r.state==='EXIT'?'NO_EXIT_BID':'NO_EXIT_BAR'});return {...r}
      }
      if(r.state==='OPEN'){
        if(!finite(r.optionRisk)){
          if(!completed||completed.key!==r.future||!(r.filled<completed.start+MIN&&completed.start+MIN<=completed.available&&completed.available<=now)||
            now-(completed.start+MIN)>BAR_AGE||completed.start<=this.lastExitBar)return null
          this.lastExitBar=completed.start
          const legacyReason=this.sign*(completed.c-r.stop)<=0?'STOP':this.sign*(completed.c-r.target)>=0?'TARGET':
            completed.start+MIN>=r.end-15*MIN?'EOD':null
          if(!legacyReason)return null
          Object.assign(r,{state:'EXIT',reason:legacyReason,exit_decision:now,exit_bar:completed.start})
          this.request=now;return {...r}
        }
        let reason=null
        const freshQuote=fresh(quote,r.option,now)&&quote.available===now&&finite(quote.bid)&&quote.bid>0
        if(freshQuote){
          const bid=quote.bid,perShareCost=(40+(r.entry+bid)*r.quantity*.0015)/r.quantity
          if(bid>=r.entry+r.optionRisk)r.stop=Math.max(r.stop,r.entry+perShareCost)
          if(bid<=r.stop)reason='STOP'
          else if(bid>=r.target)reason='TARGET'
          else if(now-r.filled>=(r.timeStop||15)*MIN&&bid<r.entry+.5*r.optionRisk)reason='TIME'
          else if(now>=r.end-20*MIN)reason='EOD'
        }
        if(!reason&&completed&&completed.key===r.future&&r.filled<completed.start+MIN&&
          completed.start+MIN<=completed.available&&completed.available<=now&&
          now-(completed.start+MIN)<=BAR_AGE&&completed.start>this.lastExitBar){
          this.lastExitBar=completed.start
          if(this.sign*(completed.c-r.underlying)<=-r.riskDistance)reason='FUTURES_INVALIDATION'
        }
        if(!reason)return null
        Object.assign(r,{state:'EXIT',reason,exit_decision:now,exit_bar:completed?.start??null})
        this.request=now
        return {...r}
      }
      if(!fresh(quote,r.option,now)||quote.available!==now||quote.at<this.request+LATENCY)return null
      if(finite(quote.bid)&&finite(quote.ask)&&0<quote.ask&&quote.ask<quote.bid)return null
      if(r.state==='PENDING'){
        if(!finite(quote.ask)||quote.ask<=0)return null
        if(!freshTrade(trade,r.future,now)||!finite(r.atr)||r.atr<=0){
          Object.assign(r,{state:'REJECTED',reason:'NO_FILL_REFERENCE'})
        }else this.fill(now,quote.ask,trade.price)
      }else{
        if(!finite(quote.bid)||quote.bid<=0)return null
        this.settle(now,quote.bid)
      }
      return {...r}
    }
  }
  class Timeline{
    constructor(line,session,{paper=true,strategy=null}={}){
      this.scanner=new Scanner(line,session,strategy)
      this.paper=paper
      this.trade=null;this.quotes=new Map();this.positions=[];this.clock=0
      this.atm=new Set()
    }
    record(now,item,seed=false){
      if(now<this.clock||item?.available>now)return []
      this.clock=now
      const records=[]
      let completed=null,quote=null
      if(item?.type==='trade'){
        this.trade=!this.trade||item.at>=this.trade.at?item:null
        if(freshTrade(this.trade,this.scanner.future.key,now)){
          this.atm=new Set(['CE','PE'].map(side=>atm(this.scanner.options,side,item.price,dayOf(now))?.key).filter(Boolean))
        }
      }else if(item?.type==='quote'){
        const old=this.quotes.get(item.key)
        if(old&&old.at>item.at)this.quotes.delete(item.key)
        else{this.quotes.set(item.key,item);quote=item}
      }else if(item?.type==='bar'){
        const result=this.scanner.evaluate(item,now,this.trade,this.quotes,seed)
        records.push(result)
        // Paper exits follow fresh live candles independently of history gaps.
        // Recovered candles rebuild indicators and never generate late exits.
        if(!seed&&Number.isSafeInteger(item.start)&&item.start%MIN===0&&
          item.key===this.scanner.future.key&&item.start>=this.scanner.session.start&&
          item.start<this.scanner.session.end&&validBar(item))completed=item
        if(this.paper&&result.outcome==='ALERT')this.positions.push(new Paper(result))
      }
      for(const position of this.positions){
        const change=position.step(now,{quote,trade:this.trade,completed})
        if(change)records.push(change)
      }
      this.positions=this.positions.filter(p=>!['CLOSED','UNRESOLVED','REJECTED'].includes(p.row.state))
      return records
    }
  }
  function publicSignal(r,futureExpiry){
    const bidSize=r.bid_qty,askSize=r.ask_qty
    const depthRatio=integer(bidSize)&&integer(askSize)&&bidSize>0&&askSize>0?bidSize/askSize:null
    const analysis={option:r.option,strike:r.strike,expiry:r.expiry,lot:r.lot,bid:r.bid,ask:r.ask,
      spread:r.spread,futureExpiry,close:r.close,price:r.price,ema5:r.ema5,ema13:r.ema13,vwap:r.vwap,
      body:r.body,atr:r.atr,change:r.change,bar:r.bar,barDelayMs:r.delay_ms,bidSize,askSize,depthRatio,
      regime:r.regime||'LEGACY',delta:r.delta??null,riskDistance:r.riskDistance??null,optionRisk:r.optionRisk??null}
    return {symbol:r.symbol,side:r.side==='CE'?'CALL':'PUT',at:r.decision,
      volume:Math.round(r.ratio*100)/100,until:Math.min(r.decision+3001,r.trade_at+3001,r.quote_at+3001),
      baselineBars:r.baseline_bars,baselineType:r.baseline_kind||'legacy',
      ...(r.strong!==undefined?{strong:r.strong,setup:r.setup,confirmed:r.confirmed}:{}),analysis}
  }
  function riskEvent(row,quote,now){
    const reference=row.analysis?.ask
    if(!finite(reference)||reference<=0||quote.key!==row.analysis.option||
      !fresh(quote,quote.key,now)||!validBook(quote)||quote.bid>reference*.95+1e-9)return null
    return {kind:'RISK_ALERT',id:publicId(row),symbol:row.symbol,side:row.side,option:quote.key,
      signalAt:row.at,at:now,reference,bid:quote.bid,drop:Math.round(10000*(1-quote.bid/reference))/100}
  }
  globalThis.RadarEngine={Indicators,Scanner,Paper,Timeline,DualRegimeStrategy,direction,atm,fresh,freshTrade,validBook,validBar,publicSignal,publicId,riskEvent}
  if(typeof module!=='undefined')module.exports=globalThis.RadarEngine
})()
