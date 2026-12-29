(() => {
  const M=globalThis.RadarMarket||(typeof require==='function'?require('./market-api.js'):null)
  const E=globalThis.RadarEngine||(typeof require==='function'?require('./signal-engine.js'):null)
  const {MIN,dayOf,dayStart,addDays,minuteOf,finite,parseBar,openingProfile,dailyMove,UpstoxApi,Calendar}=M
  const {Timeline,Paper,publicSignal,riskEvent,validBar,publicId}=E
  const MAX_SKEW=2500
  const sleep=M.delay

  class SessionEngine{
    constructor(lines,session,{record=()=>{},alert=()=>{},risk=()=>{},exit=()=>{},taken=()=>({}),chart=()=>{},paper=true,strategy=null,observeQuote=null}={}){
      this.session=session;this.lines=new Map();this.owners=new Map();this.contracts=new Map()
      this.recordRow=record;this.onAlert=alert;this.onRisk=risk;this.onExit=exit;this.getTaken=taken;this.onChart=chart
      this.observeQuote=observeQuote
      this.open=false;this.packet=0;this.stamp=0;this.offset=0;this.rows=[];this.risks=[];this.exits=[];this.triggered=new Set()
      this.realizedR=0;this.cooldowns=new Map();this.halted=false
      this.greeks=new Map()
      for(const info of lines){
        const line=new Timeline(info,session,{paper,strategy:strategy?.(info)})
        this.lines.set(info.future.key,line)
        for(const o of info.options){
          this.owners.set(o.key,line)
          this.contracts.set(o.key,{...o,symbol:info.symbol})
        }
      }
    }
    reset(){
      this.open=false;this.packet=this.stamp=this.offset=0
      for(const line of this.lines.values()){line.trade=null;line.quotes.clear()}
    }
    record(line,now,item,seed=false){
      const records=line.record(now,item,seed)
      for(let i=0;i<records.length;i++){
        const row=records[i]
        if(row.outcome==='ALERT'){
          const cooldown=this.cooldowns.get(row.symbol)||0
          const active=[...this.lines.values()].reduce((n,x)=>n+x.positions.filter(p=>['PENDING','OPEN','EXIT'].includes(p.row.state)).length,0)
          const reason=this.halted||this.realizedR<=-2.5?'DAILY_LOSS_LIMIT':now<cooldown?'STOP_OUT_COOLDOWN':active>2?'MAX_CONCURRENT_POSITIONS':null
          if(reason){line.positions=line.positions.filter(p=>p.row.decision!==row.decision);records[i]={...row,outcome:'REJECT',reason}}
        }
        if(row.state==='CLOSED'&&Number.isFinite(row.net)&&Number.isFinite(row.optionRisk)&&row.optionRisk>0){
          this.realizedR+=row.net/((row.quantity||row.lot||1)*row.optionRisk)
          if(row.reason==='STOP'||row.reason==='FUTURES_INVALIDATION')this.cooldowns.set(row.symbol,now+15*MIN)
          if(this.realizedR<=-2.5)this.halted=true
        }
      }
      for(const row of records){
        this.recordRow(row)
        if(row.outcome==='ALERT'){
          const signal=publicSignal(row,line.scanner.future.expiry)
          this.rows.unshift(signal)
          if(this.rows.length>150)this.rows.pop()
          this.onAlert(signal)
        }
        if(row.state==='EXIT'){
          const event={symbol:row.symbol,side:row.side==='CE'?'CALL':'PUT',signalAt:row.decision,
            option:row.option,reason:row.reason,at:row.exit_decision,bar:row.exit_bar}
          this.exits.unshift(event)
          if(this.exits.length>150)this.exits.pop()
          this.onExit(event)
        }
      }
    }
    quote(line,q,now){
      const greek=this.greeks.get(q.key)
      if(greek&&now-greek.at<=30000)q.delta=greek.delta
      this.record(line,now,q)
      if(this.observeQuote&&line.atm.has(q.key)){
        try{this.observeQuote(q,this.contracts.get(q.key),now)}catch{} // Research must not interrupt the scanner.
      }
      const tracks=this.getTaken()
      for(const [id,item] of Object.entries(tracks)){
        if(item.triggered||this.triggered.has(id)||!item.row)continue
        const event=riskEvent(item.row,q,now)
        if(!event)continue
        this.triggered.add(id)
        this.risks.unshift(event)
        if(this.risks.length>150)this.risks.pop()
        this.recordRow(event)
        this.onRisk(event)
      }
    }
    setGreek(key,delta,at=Date.now()){
      if(!this.contracts.has(key)||!finite(delta)||!Number.isSafeInteger(at))return
      this.greeks.set(key,{delta,at})
      const owner=this.owners.get(key),quote=owner?.quotes.get(key)
      if(quote)quote.delta=delta
    }
    receive(packet,now=Date.now()){
      const status=packet.marketInfo?.segmentStatus?.NSE_FO
      if(status){
        if(status==='NORMAL_OPEN')this.open=true
        else this.reset()
      }
      if(!this.open||packet.type!=='live_feed'||now<this.session.start||now>this.session.end)return false
      const stamp=packet.currentTs
      if(!Number.isSafeInteger(stamp)||stamp<this.stamp||stamp>now+MAX_SKEW){
        this.recordRow({reason:'INVALID_PACKET_TIME',received:now,packet_lead_ms:finite(stamp)?stamp-now:null})
        return false
      }
      this.stamp=stamp;this.offset=Math.max(this.offset,stamp-now)
      const quoteAt=stamp-this.offset,bars=[],quotes=[]
      for(const [key,feed] of Object.entries(packet.feeds||{})){
        const future=this.lines.get(key),line=future||this.owners.get(key)
        if(!line)continue
        const market=feed?.fullFeed?.marketFF
        if(!market){if(future)line.trade=null;else line.quotes.delete(key);continue}
        if(!future){
          this.onChart(key,market,stamp,now,quoteAt)
          const top=market.marketLevel?.bidAskQuote?.[0]
          if(!top){line.quotes.delete(key);continue}
          const minute=market.marketOHLC?.ohlc?.find(b=>b.interval==='I1'&&b.ts+MIN<=Math.min(stamp,now))
          quotes.push([line,{type:'quote',key,bid:top.bidP,ask:top.askP,at:quoteAt,available:now,
            volumeBar:minute?.ts,optionBar:minute&&{v:minute.vol,o:minute.open,h:minute.high,l:minute.low,c:minute.close},
            bidQty:Number.isSafeInteger(top.bidQ)?top.bidQ:null,askQty:Number.isSafeInteger(top.askQ)?top.askQ:null}])
          continue
        }
        const lt=market.ltpc
        if(!lt||!Number.isSafeInteger(lt.ltt)||lt.ltt>stamp||!finite(lt.ltp)||lt.ltp<=0){
          line.trade=null
          continue
        }
        this.record(line,now,{type:'trade',key,price:lt.ltp,at:lt.ltt-this.offset,available:now})
        this.packet=now
        for(const b of market.marketOHLC?.ohlc||[]){
          if(b.interval!=='I1'||!Number.isSafeInteger(b.ts)||b.ts+MIN>Math.min(stamp,now))continue
          if(b.ts<line.scanner.expected&&(!line.positions.length||now-(b.ts+MIN)>5000))continue
          const bar={type:'bar',key,start:b.ts,o:b.open,h:b.high,l:b.low,c:b.close,v:b.vol,available:now}
          if(validBar(bar))bars.push([line,bar])
        }
      }
      for(const [line,q] of quotes)this.quote(line,q,now)
      for(const [line,b] of bars)this.record(line,now,b)
      return true
    }
    seed(key,raw,now){
      const line=this.lines.get(key)
      if(!line)return
      const candles=new Map()
      for(const row of raw||[]){
        const b=parseBar(row,key,dayOf(this.session.start),now)
        if(b&&b.start>=line.scanner.expected&&b.start<Math.min(this.session.end,now-now%MIN))
          candles.set(b.start,{...b,type:'bar'})
      }
      while(candles.has(line.scanner.expected)){
        const before=line.scanner.expected
        this.record(line,now,candles.get(before),true)
        if(line.scanner.expected===before)break
      }
    }
    restorePaper(records,now){
      const latest=new Map()
      for(const item of records||[]){
        const row=item?.row
        if(!row||!['OPEN','EXIT','CLOSED','UNRESOLVED','REJECTED'].includes(row.state)||
          typeof row.future!=='string'||typeof row.option!=='string'||!Number.isSafeInteger(row.decision))continue
        latest.set([row.future,row.option,row.decision].join('|'),row)
      }
      for(const row of latest.values()){
        if(!['OPEN','EXIT'].includes(row.state)||row.end<=now||!Number.isSafeInteger(row.filled)||
          !Number.isFinite(row.entry)||!Number.isFinite(row.stop)||!Number.isFinite(row.target)||
          !['CE','PE'].includes(row.side))continue
        const line=this.lines.get(row.future),option=this.contracts.get(row.option)
        if(!line||!option||option.side!==row.side||line.scanner.symbol!==row.symbol)continue
        const position=new Paper(row)
        position.row={...row}
        position.last=Math.max(row.decision,row.filled,row.exit_decision||0)
        position.request=row.exit_decision||row.decision
        position.lastExitBar=row.exit_bar??-1
        line.positions.push(position)
      }
    }
    wanted(chartKeys=[]){
      const set=new Set([...this.lines.keys(),...chartKeys])
      for(const line of this.lines.values()){
        for(const key of line.atm)set.add(key)
        for(const pos of line.positions)set.add(pos.row.option)
      }
      const taken=this.getTaken()
      for(const id of this.triggered)if(!taken[id])this.triggered.delete(id)
      this.risks=this.risks.filter(r=>taken[r.id])
      for(const [id,item] of Object.entries(taken)){
        if(!item.triggered&&item.row?.analysis?.option)set.add(item.row.analysis.option)
        if(item.triggered)this.triggered.add(id)
      }
      return set
    }
    stopTick(now){
      for(const line of this.lines.values())if(line.positions.length)this.record(line,now)
    }
    snapshot(now){
      const status=now>=this.session.end?'Market closed':now<this.session.start?'Pre-market':
        this.open&&now-this.packet<=10000?'Scanning':'Waiting for fresh data'
      return {now,status,rows:this.rows.filter(r=>now-r.at>=0&&now-r.at<300000)
        .map(r=>status==='Scanning'?r:{...r,until:0}),risks:this.risks.filter(r=>now-r.at<300000),
        exits:this.exits.filter(r=>now-r.at<300000)}
    }
  }

  async function runPool(items,work,active,limit=3){
    const queue=[...items]
    await Promise.all(Array.from({length:Math.min(limit,queue.length)},async()=>{
      while(queue.length&&active())await work(queue.shift())
    }))
  }
  class BrowserScanner{
    constructor(token,{emit,record,taken,storage,api=null,WebSocketClass=WebSocket,onAuthError=()=>{},paper=true,morningBrief=true,strategy=null,onReady=()=>{},observeQuote=null}){
      this.api=api||new UpstoxApi(token);this.emit=emit;this.record=record;this.taken=taken
      this.storage=storage;this.WebSocketClass=WebSocketClass;this.onAuthError=onAuthError
      this.paper=paper;this.morningBrief=morningBrief
      this.strategy=strategy;this.onReady=onReady
      this.observeQuote=observeQuote
      this.calendar=new Calendar(this.api);this.day=dayOf(Date.now())
      this.status='Checking token';this.active=true;this.engine=null;this.socket=null;this.connecting=false
      this.subscribed=new Set();this.chartPorts=new Map();this.chartLast=new Map()
      this.daily=new Map();this.previousDay=null;this.attempted=0;this.historyDone=false;this.profileStarted=false
      this.backfillBusy=false;this.backfillRetry=new Map();this.nextConnect=0;this.nextPulse=0
      this.timer=null;this.lastSocketMessage=0;this.authorizedUrl=null;this.brief=null
      this.lastSubscription=0
      this.greeksNext=0;this.greeksBusy=false
    }
    async start(authorizedUrl=null){
      try{
        this.authorizedUrl=authorizedUrl||await this.api.authorize()
        if(!this.active)return
        this.status='Loading instruments';this.publish()
        const session=await this.calendar.session(this.day)
        if(!this.active)return
        if(!session){this.status='Market closed';this.publish();return}
        const records=await (this.strategy?this.api.webMaster():this.api.master())
        if(!this.active)return
        const info=await M.universe(records,this.day,this.calendar)
        if(!this.active)return
        if(!info.length)throw Error('No eligible instruments')
        this.info=info
        this.engine=new SessionEngine(info,session,{
          record:row=>this.record(row),alert:()=>this.publish(),risk:()=>this.publish(),exit:()=>this.publish(),
            taken:this.taken,chart:(...args)=>this.chartTick(...args),paper:this.paper,strategy:this.strategy,observeQuote:this.observeQuote
        })
        this.onReady(this.engine)
        if(this.paper&&this.storage?.journalDay){
          try{this.engine.restorePaper(await this.storage.journalDay(this.day),Date.now())}
          catch{this.record({reason:'PAPER_RESTORE_FAILED',received:Date.now()})}
        }
        if(!this.active)return
        this.status=Date.now()>=session.end?'Market closed':'Pre-market'
        if(Date.now()<session.start-5*MIN||Date.now()>=session.end)this.authorizedUrl=null
        this.publish()
        this.timer=setInterval(()=>this.tick().catch(()=>{}),750)
        this.tick().catch(()=>{})
      }catch(error){
        if(!this.active)return
        this.status=[401,403].includes(error.status)?'Token rejected':'Scanner startup failed'
        this.errorCode=error.status||0
        if(this.status==='Token rejected')this.onAuthError()
        this.publish()
      }
    }
    publish(){
      if(!this.active)return
      const now=Date.now()
      const state=this.engine?this.engine.snapshot(now):{now,status:this.status,rows:[],risks:[]}
      if(this.brief)state.brief=this.brief
      this.emit(state)
    }
    async tick(){
      if(!this.active||!this.engine)return
      const now=Date.now(),session=this.engine.session
      if(!this.strategy&&!this.profileStarted&&minuteOf(now)>=490){
        this.profileStarted=true
        this.loadHistory().catch(()=>{this.historyDone=true;this.refreshBrief()})
      }
      if(now>=session.start-5*MIN&&now<session.end){
        if(!this.socket&&!this.connecting&&now>=this.nextConnect)this.openSocket().catch(()=>{})
        if(this.socket?.readyState===1&&now-this.lastSocketMessage>30000&&now>=session.start)this.socket.close()
        this.updateSubscriptions()
        if(this.engine.open&&now>=this.greeksNext)this.refreshGreeks().catch(()=>{})
        if(this.engine.open&&!this.backfillBusy)this.backfill().catch(()=>{})
      }else if(now>=session.end&&this.socket){this.socket.close()}
      this.engine.stopTick(now)
      if(now>=this.nextPulse){
        this.nextPulse=now+5000
        this.refreshBrief()
        this.publish()
      }
    }
    async refreshGreeks(){
      if(this.greeksBusy||!this.active||!this.engine)return
      this.greeksBusy=true;this.greeksNext=Date.now()+5000
      try{
        const keys=[...new Set([...this.engine.lines.values()].flatMap(line=>[...line.atm]))]
        for(let i=0;i<keys.length&&this.active;i+=50){
          const data=await this.api.optionGreeks(keys.slice(i,i+50))
          const byKey=new Map()
          for(const row of Object.values(data||{}))if(typeof row?.instrument_token==='string'&&finite(row.delta))byKey.set(row.instrument_token,row.delta)
          for(const key of keys.slice(i,i+50)){
            const delta=byKey.get(key);if(finite(delta))this.engine.setGreek(key,delta,Date.now())
          }
        }
      }finally{this.greeksBusy=false}
    }
    async openSocket(){
      if(!this.active||this.connecting||this.socket)return
      this.connecting=true
      try{
        const uri=this.authorizedUrl||await this.api.authorize()
        this.authorizedUrl=null
        if(!this.active)return
        const ws=new this.WebSocketClass(uri)
        this.socket=ws;this.subscribed.clear();this.engine.reset();this.lastSocketMessage=Date.now()
        ws.binaryType='arraybuffer'
        ws.onopen=()=>{if(this.active&&this.socket===ws)this.updateSubscriptions(true)}
        ws.onmessage=event=>{
          if(!this.active||this.socket!==ws)return
          this.lastSocketMessage=Date.now()
          try{
            this.engine.receive(globalThis.RadarFeedCodec.decodeFeed(event.data),Date.now())
            this.updateSubscriptions()
          }catch{this.record({reason:'INVALID_FEED_PACKET',received:Date.now()})}
        }
        ws.onerror=()=>{if(this.socket===ws)ws.close()}
        ws.onclose=()=>{
          if(this.socket!==ws)return
          this.socket=null;this.subscribed.clear();this.engine.reset();this.nextConnect=Date.now()+5000
          this.publish()
        }
      }catch(error){
        this.nextConnect=Date.now()+10000
        if([401,403].includes(error.status)){this.errorCode=error.status;this.onAuthError();this.stop()}
      }finally{this.connecting=false}
    }
    updateSubscriptions(force=false){
      const ws=this.socket
      if(!ws||ws.readyState!==1||!this.active)return
      if(!force&&Date.now()-this.lastSubscription<250)return
      this.lastSubscription=Date.now()
      const wanted=this.engine.wanted(this.chartPorts.keys())
      const remove=[...this.subscribed].filter(key=>!wanted.has(key))
      const add=[...wanted].filter(key=>!this.subscribed.has(key))
      const send=(method,keys)=>{
        if(!keys.length)return
        const message={guid:crypto.randomUUID(),method,data:{mode:'full',instrumentKeys:keys}}
        ws.send(new TextEncoder().encode(JSON.stringify(message)))
      }
      try{
        send('unsub',remove);for(const key of remove)this.subscribed.delete(key)
        send('sub',add);for(const key of add)this.subscribed.add(key)
      }catch{ws.close()}
    }
    async backfill(){
      if(this.backfillBusy||!this.active)return
      const now=Date.now()
      const candidates=[...this.engine.lines].filter(([key,line])=>line.scanner.expected+MIN+5000<now&&
        now<line.scanner.session.end&&(this.backfillRetry.get(key)||0)<=now)
        .sort((a,b)=>Number(b[1].positions.length>0)-Number(a[1].positions.length>0)).slice(0,4)
      if(!candidates.length)return
      this.backfillBusy=true
      try{
        for(const [key] of candidates)this.backfillRetry.set(key,now+120000)
        await Promise.all(candidates.map(async([key])=>{
          try{const raw=await this.api.intraday(key);if(this.active)this.engine.seed(key,raw,Date.now())}
          catch(error){this.record({reason:'HISTORY_ERROR',future:key,received:Date.now()});if(error.status===429)this.backfillRetry.set(key,Date.now()+60000)}
        }))
      }finally{this.backfillBusy=false}
    }
    async loadHistory(){
      const saved=await this.storage?.get('market-context-'+this.day).catch(()=>null)
      if(saved){
        for(const [key,profile] of Object.entries(saved.openings||{})){
          const line=this.engine.lines.get(key);if(line){line.scanner.profile=profile
            if(line.scanner.strategy)line.scanner.strategy.profile=profile}
        }
        this.daily=new Map(saved.daily||[])
        this.previousDay=saved.previousDay||null
        this.attempted=this.daily.size
        this.historyDone=saved.historyDone===true
        this.refreshBrief()
        if(this.historyDone&&Object.keys(saved.openings||{}).length>=this.info.length*.7)return
      }
      const previous=await this.calendar.previous(this.day)
      this.previousDay=previous[0]
      const active=()=>this.active
      const opening=async()=>{
        if(minuteOf(Date.now())>=570)return
        await runPool(this.info,async info=>{
          const line=this.engine.lines.get(info.future.key)
          if(line.scanner.profile)return
          try{
            const raw=await this.api.history(info.future.key,'minutes',addDays(this.day,-1),addDays(this.day,-24))
            if(this.active){line.scanner.profile=openingProfile(raw,this.day)
              if(line.scanner.strategy)line.scanner.strategy.profile=line.scanner.profile}
          }catch{}
        },active)
      }
      const daily=async()=>{
        if(!this.morningBrief)return
        await runPool(this.info,async info=>{
          if(this.daily.has(info.symbol))return
          try{
            const raw=await this.api.history(info.future.equity,'days',previous[0],addDays(this.day,-24))
            const data=dailyMove(raw,previous[0],previous[1])
            if(data&&this.active)this.daily.set(info.symbol,data)
          }catch{}
          finally{this.attempted++;this.refreshBrief()}
        },active)
        this.historyDone=true;this.refreshBrief()
      }
      if(minuteOf(Date.now())<540){await daily();await opening()}else{await opening();await daily()}
      if(this.active){
        const openings=Object.fromEntries([...this.engine.lines].filter(([,l])=>l.scanner.profile).map(([k,l])=>[k,l.scanner.profile]))
        await this.storage?.put('market-context-'+this.day,{openings,daily:[...this.daily],previousDay:this.previousDay,
          historyDone:this.historyDone}).catch(()=>{})
      }
    }
    refreshBrief(){
      if(!this.morningBrief)return
      const at=dayStart(this.day)+510*MIN
      if(Date.now()<at||!this.info)return
      const ranked=[...this.daily].sort((a,b)=>b[1].change-a[1].change)
      const up=ranked.filter(([,v])=>v.change>0).length,down=ranked.filter(([,v])=>v.change<0).length
      const winners=ranked.filter(([,v])=>v.change>0).slice(0,3).map(([s,v])=>s+' +'+v.change.toFixed(1)+'%').join(', ')
      const unusual=ranked.filter(([,v])=>v.volumeRatio>=1.5).sort((a,b)=>b[1].volumeRatio-a[1].volumeRatio)
        .slice(0,3).map(([s,v])=>s+' '+v.volumeRatio.toFixed(1)+'x').join(', ')
      const date=this.previousDay?new Date(dayStart(this.previousDay)+M.IST).toLocaleDateString('en-GB',{day:'2-digit',month:'short',timeZone:'UTC'}):'Previous session'
      const lines=[ranked.length?date+': '+up+' up, '+down+' down':this.historyDone?'History unavailable':'Loading historical data…',
        'Top gainers: '+(winners||(this.historyDone?'none found':'loading…')),
        'Watch today (high volume): '+(unusual||(this.historyDone?'none found':'loading…')),
        'Coverage: '+ranked.length+'/'+this.info.length+' stocks']
      const brief={at,lines,message:lines.slice(0,3).join('\n'),pending:!this.historyDone,ready:this.historyDone&&!!ranked.length}
      if(JSON.stringify(brief)!==JSON.stringify(this.brief)){this.brief=brief;this.publish()}
    }
    contract(request){
      const c=this.engine?.contracts.get(request?.option)
      return c&&c.expiry===request.expiry&&c.side===request.side&&c.strike===Number(request.strike)?c:null
    }
    chartTick(key,market,stamp,received,quoteAt){
      if(!this.chartPorts.has(key))return
      const lt=market.ltpc
      if(!lt||!finite(lt.ltp)||lt.ltp<=0||!Number.isSafeInteger(lt.ltt)||lt.ltt>stamp)return
      const previous=this.chartLast.get(key)
      if(previous&&lt.ltt<previous.tradeAt)return
      const bars=[]
      for(const b of market.marketOHLC?.ohlc||[]){
        const bar={o:b.open,h:b.high,l:b.low,c:b.close,v:b.vol??0}
        if(b.interval==='I1'&&Number.isSafeInteger(b.ts)&&b.ts%MIN===0&&b.ts<=stamp&&validBar(bar))
          bars.push([b.ts,bar.o,bar.h,bar.l,bar.c,bar.v])
      }
      const live={price:lt.ltp,tradeAt:lt.ltt,received,quoteAt,bars}
      this.chartLast.set(key,live)
      if(!previous||received-(previous.sent||0)>=500){
        live.sent=received
        for(const port of this.chartPorts.get(key)||[])try{port.postMessage({live})}catch{}
      }else live.sent=previous.sent
    }
    async addChart(port,request){
      const c=this.contract(request)
      if(!c){port.postMessage({error:'This exact option is unavailable in today’s scanner.'});return null}
      const key=c.key
      if(!this.chartPorts.has(key))this.chartPorts.set(key,new Set())
      this.chartPorts.get(key).add(port)
      port.postMessage({contract:{symbol:c.symbol,strike:c.strike,side:c.side,expiry:c.expiry}})
      this.updateSubscriptions()
      const refresh=async()=>{
        try{
          const raw=await this.api.intraday(key)
          if(!this.active||!this.chartPorts.get(key)?.has(port))return
          const bars=(raw||[]).map(row=>parseBar(row,key,this.day,Date.now())).filter(Boolean)
            .sort((a,b)=>a.start-b.start).map(b=>[b.start,b.o,b.h,b.l,b.c,b.v])
          port.postMessage({history:bars,historyAt:Date.now()})
          if(this.chartLast.has(key))port.postMessage({live:this.chartLast.get(key)})
        }catch{try{port.postMessage({historyError:'Could not refresh option candles.'})}catch{}}
      }
      refresh()
      const timer=setInterval(refresh,60000)
      const release=()=>{
        clearInterval(timer)
        const ports=this.chartPorts.get(key)
        ports?.delete(port)
        if(ports&&!ports.size){this.chartPorts.delete(key);this.chartLast.delete(key)}
        this.updateSubscriptions()
      }
      port.onDisconnect.addListener(release)
      return key
    }
    stop(){
      this.active=false
      clearInterval(this.timer)
      if(this.socket){const ws=this.socket;this.socket=null;ws.close()}
      for(const ports of this.chartPorts.values())for(const port of ports)try{port.disconnect()}catch{}
      this.chartPorts.clear()
    }
  }
  globalThis.RadarBrowserScanner={SessionEngine,BrowserScanner}
  if(typeof module!=='undefined')module.exports=globalThis.RadarBrowserScanner
})()
