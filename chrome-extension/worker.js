importScripts('browser-storage.js','market-api.js','feed-codec.js','signal-engine.js','browser-scanner.js','kite-links.js')
const MAX_AGE = 300000
const CARD_SHOW_MS = 60000
let scanner=null, scannerCycle=null, starting=null, generation=0, nextStart=0
let token=null, remembered=false, tokenVault=true, tokenNotice='', autoConnect=true
let muted=false, seen={}, warning='', lastBrief=0, lastReadyBrief=0
let testAt=0, focusedAlert=null, alertWindowId=null, openingAlert=null, popupWarning=''
let savedBrief=null, daySignals=new Map(), taken={}
let current={status:'Token required',rows:[]}
let journalQueue=[],journalTimer=null,journalWrites=Promise.resolve()
const setup=(async()=>{
  try{await chrome.storage.local.setAccessLevel?.({accessLevel:'TRUSTED_CONTEXTS'})}catch{}
  try{await chrome.storage.session.setAccessLevel?.({accessLevel:'TRUSTED_CONTEXTS'})}catch{}
  const data=await chrome.storage.local.get(['muted','seen','lastBrief','lastReadyBrief','savedBrief','autoConnect','taken','savedRows'])
  muted=data.muted===true;seen=data.seen||{};lastBrief=data.lastBrief||0;lastReadyBrief=data.lastReadyBrief||0
  savedBrief=data.savedBrief||null;autoConnect=data.autoConnect!==false;taken=data.taken||{}
  rememberRows(data.savedRows||[],Date.now(),false)
  try{token=await RadarStorage.readToken();remembered=!!token}catch{tokenVault=false}
  if(!token){try{token=(await chrome.storage.session.get('analyticsSessionToken')).analyticsSessionToken||null}catch{}}
  if(token)current.status=autoConnect?'Connecting':'Scanner offline'
})()

function journal(row){
  const at=row.decision||row.received||row.at||Date.now()
  journalQueue.push({day:RadarMarket.dayOf(at),row})
  if(journalQueue.length>=200)flushJournal()
  else if(!journalTimer)journalTimer=setTimeout(flushJournal,1000)
}
function flushJournal(){
  clearTimeout(journalTimer);journalTimer=null
  const rows=journalQueue;journalQueue=[]
  if(rows.length)journalWrites=journalWrites.then(()=>RadarStorage.journalRows(rows)).catch(()=>{
    warning='Could not save the private diagnostic log.'
  })
  return journalWrites
}

function inWindow(brief, now){
  // Retain the summary for the entire IST calendar day.
  return brief && Number.isSafeInteger(brief.at) && brief.at%86400000===180*60000 &&
    now>=brief.at && now-brief.at<15.5*60*60000 &&
    typeof brief.message==='string' && brief.message.length<=650 &&
    Array.isArray(brief.lines) && brief.lines.length===4 &&
    brief.lines.every(line=>typeof line==='string' && line.length<=220)
}

function compactBrief(brief){
  // Older scanners may still include the optional news panel.
  if(brief.lines[2].startsWith('News') || brief.lines[2].startsWith('Possible events') ||
      brief.lines[2].startsWith('No event flags')){
    const [trend,volume,,coverage]=brief.lines
    const lines=[
      trend.replace(/^5 sessions · (\d+) up, (\d+) down/, '5-day trend: $1 rising, $2 falling'),
      volume.replace('Prior volume · ','Unusual volume: '),
      coverage.split(/; news| · Web/)[0]
    ]
    return {...brief,lines,message:lines.slice(0,2).join('\n')}
  }
  if(!brief.lines[0].startsWith('5 sessions · ') && !brief.lines[1].startsWith('Prior volume · '))return brief
  const [trend,volume,news,coverage]=brief.lines
  const lines=[
    trend.replace(/^5 sessions · (\d+) up, (\d+) down/, '5-day trend: $1 rising, $2 falling'),
    volume.replace('Prior volume · ','Unusual volume: ').replace('no outliers','none found'),
    news.replace('Possible events · ','News to watch: ').replace('No event flags in available data','News: no flagged events'),
    coverage
  ]
  return {...brief,lines,message:lines.slice(0,3).join('\n')}
}

async function announceBrief(brief){
  // Only morning notifications are pushed; the summary remains visible all day.
  if(Date.now()-brief.at>=45*60000)return
  if(brief.pending || brief.ready===false)return
  if(brief.ready===true ? lastReadyBrief>=brief.at : lastBrief>=brief.at)return
  lastBrief=brief.at
  if(brief.ready===true)lastReadyBrief=brief.at
  if(!muted){
    try{
      await chrome.notifications.create('brief-'+brief.at,{
        type:'basic',iconUrl:chrome.runtime.getURL('radar128.png'),
        title:'Momentum Radar · 08:30 IST',message:brief.message,eventTime:brief.at
      })
    }catch{
      warning='Briefing failed. Check Chrome notification permissions.'
      lastBrief=0
      lastReadyBrief=0
      return
    }
  }
  await chrome.storage.local.set({lastBrief,lastReadyBrief})
}

function validShape(row, now) {
  return row && ['CALL','PUT'].includes(row.side) &&
    typeof row.symbol === 'string' && /^[A-Z0-9&.\- ]{1,40}$/.test(row.symbol) &&
    Number.isSafeInteger(row.at) && now >= row.at &&
    Number.isFinite(row.volume) && Number.isSafeInteger(row.until)
}

function valid(row, now){
  return validShape(row,now) && now-row.at<MAX_AGE
}

function istDay(at){return Math.floor((at+19800000)/86400000)}
function scannerDay(at){return istDay(at-8*3600000)}
function signalId(row){return [row.symbol,row.side,row.at].join('-')}

function cleanTaken(now){
  let changed=false
  for(const [id,item] of Object.entries(taken)){
    if(!item.row||!validShape(item.row,now)||istDay(item.row.at)!==istDay(now)){
      delete taken[id];changed=true
    }
  }
  if(changed)chrome.storage.local.set({taken}).catch(()=>{})
}
function rememberRows(rows,now,persist=true){
  let changed=false
  for(const [id,row] of daySignals)if(istDay(row.at)!==istDay(now)){daySignals.delete(id);changed=true}
  for(const row of rows){
    if(!validShape(row,now)||istDay(row.at)!==istDay(now))continue
    const id=signalId(row)
    if(!daySignals.has(id)){daySignals.set(id,row);changed=true}
  }
  if(changed&&persist)chrome.storage.local.set({savedRows:[...daySignals.values()]}).catch(()=>{})
}

function refreshBadge(){
  if(!chrome.action)return
  const now=Date.now()
  const rows=current.rows.filter(row=>valid(row,now))
  const testVisible=testAt>0 && now-testAt<MAX_AGE
  const side=rows.length===1?rows[0].side:null
  const text=rows.length>1?String(rows.length):side||(testVisible?'TEST':'')
  chrome.action.setBadgeText({text}).catch(()=>{})
  chrome.action.setBadgeBackgroundColor({color:side==='CALL'?'#147a55':side==='PUT'?'#bc2948':'#583ecd'}).catch(()=>{})
}

async function showSignalWindow(){
  if(typeof chrome.windows?.create==='function'){
    if(alertWindowId!==null){
      try{
        await chrome.windows.update(alertWindowId,{focused:true})
        return true
      }catch{
        alertWindowId=null
      }
    }
    try{
      const window=await chrome.windows.create({
        url:chrome.runtime.getURL('popup.html?alert=1'),
        type:'popup',width:428,height:470,focused:true
      })
      if(Number.isInteger(window?.id)){
        alertWindowId=window.id
        return true
      }
    }catch{}
  }
  try{
    await chrome.action.openPopup()
    return true
  }catch{
    return false
  }
}

function openSignalPopup(){
  if(!openingAlert){
    openingAlert=showSignalWindow().then(opened=>{
      popupWarning=opened?'':'Chrome could not open the alert card. Use the toolbar badge or notification.'
    }).finally(()=>{openingAlert=null})
  }
  return openingAlert
}

chrome.windows?.onRemoved?.addListener(id=>{
  if(id===alertWindowId)alertWindowId=null
})

async function receive(data, test=false) {
  await setup
  const now = Date.now()
  if (!Number.isSafeInteger(data.now) || Math.abs(now-data.now)>3000 || !Array.isArray(data.rows)) return
  const incomingBrief=!test && inWindow(data.brief,now)?compactBrief(data.brief):null
  if(incomingBrief && incomingBrief.ready!==false && !incomingBrief.pending &&
      JSON.stringify(incomingBrief)!==JSON.stringify(savedBrief)){
    savedBrief=incomingBrief
    chrome.storage.local.set({savedBrief}).catch(()=>{})
  }
  const brief=incomingBrief && !incomingBrief.pending?incomingBrief:
    (inWindow(savedBrief,now)?savedBrief:incomingBrief)
  const rows=data.rows.filter(r=>valid(r,now)).slice(0,150)
  if(!test){
    cleanTaken(now)
    rememberRows(rows,now)
  }
  current={status:String(data.status), rows, test, brief,
    tokenVault,remembered,tokenNotice}
  refreshBadge()
  for(const [id,stamp] of Object.entries(seen)) if(now-stamp>MAX_AGE) delete seen[id]
  const tasks=[]
  let newestSignal=null
  let newestRisk=null
  let newestExit=null
  let changedTaken=false
  if(!test && Array.isArray(data.risks)){
    for(const risk of data.risks){
      const item=taken[risk.id]
      if(!item||item.triggered||!Number.isSafeInteger(risk.at)||risk.at>now||
        !Number.isFinite(risk.bid)||!Number.isFinite(risk.drop)||risk.drop<4.99)continue
      item.triggered=true
      changedTaken=true
      if(muted||now-risk.at>3000||data.status!=='Scanning')continue
      if(!newestRisk||risk.at>newestRisk.at)newestRisk={...risk,row:item.row}
      tasks.push(chrome.notifications.create('risk-'+risk.id,{
        type:'basic',iconUrl:chrome.runtime.getURL('radar128.png'),
        title:'RISK · '+item.row.symbol+' '+item.row.side,
        message:'Option bid ₹'+risk.bid.toFixed(2)+' · down '+risk.drop.toFixed(1)+'%',
        eventTime:risk.at
      }).catch(()=>{warning='Notification failed. Check Chrome notification permissions.'}))
    }
  }
  if(changedTaken)tasks.push(chrome.storage.local.set({taken}))
  if(!test&&Array.isArray(data.exits)){
    for(const exit of data.exits){
      if(!['STOP','TARGET','EOD'].includes(exit.reason)||!Number.isSafeInteger(exit.at)||
        exit.at>now||now-exit.at>3000)continue
      const row=daySignals.get([exit.symbol,exit.side,exit.signalAt].join('-'))
      if(!row||row.analysis?.option!==exit.option)continue
      const id=['paper-exit',exit.symbol,exit.side,exit.signalAt].join('-')
      if(seen[id])continue
      seen[id]=exit.at
      if(muted||data.status!=='Scanning')continue
      const label=exit.reason==='STOP'?'Stop reached':exit.reason==='TARGET'?'Target reached':'End-of-day exit'
      if(!newestExit||exit.at>newestExit.at)newestExit={...exit,row,label}
      tasks.push(chrome.notifications.create(id,{
        type:'basic',iconUrl:chrome.runtime.getURL('radar128.png'),
        title:'PAPER EXIT · '+exit.symbol+' '+exit.side,
        message:label+' · simulated position',eventTime:exit.at
      }).catch(()=>{warning='Notification failed. Check Chrome notification permissions.'}))
    }
  }
  for(const r of rows){
    const id=[test?'sample':'radar',r.symbol,r.side,r.at].join('-')
    if(seen[id])continue
    seen[id]=r.at
    if(muted || r.until<=now || now-r.at>3000 || (!test && data.status!=='Scanning'))continue
    if(!test && (!newestSignal || r.at>newestSignal.at))newestSignal=r
    tasks.push(chrome.notifications.create(id,{
      type:'basic',iconUrl:chrome.runtime.getURL('radar128.png'),
      title:(test?'TEST · ':'')+r.side+' · '+r.symbol,
      message:new Date(r.at).toLocaleTimeString('en-GB',{timeZone:'Asia/Kolkata'})+' IST',
      eventTime:r.at
    }).then(()=>{
      setTimeout(()=>chrome.notifications.clear(id),10000)
    }).catch(()=>{warning='Notification failed. Check Chrome notification permissions.'}))
  }
  if(newestRisk){
    focusedAlert={...newestRisk.row,at:newestRisk.at,signalAt:newestRisk.row.at,example:false,
      risk:{bid:newestRisk.bid,drop:newestRisk.drop,reference:newestRisk.reference},showUntil:now+CARD_SHOW_MS}
    tasks.push(openSignalPopup())
  }else if(newestExit){
    focusedAlert={...newestExit.row,at:newestExit.at,signalAt:newestExit.row.at,example:false,
      paperExit:{reason:newestExit.reason,label:newestExit.label},showUntil:now+CARD_SHOW_MS}
    tasks.push(openSignalPopup())
  }else if(newestSignal){
    focusedAlert={...newestSignal,example:false,showUntil:now+CARD_SHOW_MS}
    tasks.push(openSignalPopup())
  }
  if(incomingBrief)tasks.push(announceBrief(incomingBrief))
  if(tasks.length)await Promise.all([chrome.storage.local.set({seen}), ...tasks])
}

function view(){
  const now=Date.now()
  if(focusedAlert&&now>=focusedAlert.showUntil)focusedAlert=null
  rememberRows([],now);cleanTaken(now)
  return {...current,tokenVault,remembered,tokenNotice,
    brief:inWindow(current.brief,now)?current.brief:(inWindow(savedBrief,now)?savedBrief:null),rows:current.rows.filter(r=>valid(r,now)),
    dayRows:[...daySignals.values()].sort((a,b)=>b.at-a.at),muted,warning:warning||popupWarning,
    nativeStarting:!!starting,nativeRunning:!!scanner,focusedAlert,taken,trackingReady:!!scanner?.engine,
    testAt:testAt>0&&now-testAt<MAX_AGE?testAt:0}
}
function stopScanner(){
  generation++
  if(scanner)scanner.stop()
  scanner=null;starting=null;scannerCycle=null
  current={status:token?'Scanner offline':'Token required',rows:[]}
  refreshBadge();flushJournal()
}
async function tokenRejected(){
  stopScanner();token=null;remembered=false
  try{await RadarStorage.forgetToken()}catch{}
  try{await chrome.storage.session.remove('analyticsSessionToken')}catch{}
  current={status:'Token rejected',rows:[]};tokenNotice='Saved token expired or was rejected. Enter a new token.'
}
function validToken(value){return typeof value==='string'&&value.length>0&&value.length<=4096&&/^[!-~]+$/.test(value)}
function connect(newToken=null,remember=null){
  if(starting)return starting
  if(!newToken&&(!autoConnect||!token||Date.now()<nextStart))return Promise.resolve(false)
  if(!newToken&&scanner&&scannerCycle===scannerDay(Date.now())&&current.status!=='Scanner startup failed')return Promise.resolve(true)
  if(scanner)stopScanner()
  const id=++generation,credential=newToken||token
  current={status:'Checking token',rows:[]};tokenNotice=''
  starting=(async()=>{
    try{
      const api=new RadarMarket.UpstoxApi(credential)
      const uri=await api.authorize()
      if(id!==generation)return false
      token=credential
      if(remember===true){
        try{await RadarStorage.rememberToken(credential);remembered=true;tokenVault=true}
        catch{remembered=false;tokenVault=false;tokenNotice='Could not save the token in this browser profile.'}
      }else if(remember===false){
        try{await RadarStorage.forgetToken();remembered=false}catch{tokenNotice='Could not remove the saved token.'}
      }
      try{
        if(remembered)await chrome.storage.session.remove('analyticsSessionToken')
        else await chrome.storage.session.set({analyticsSessionToken:credential})
      }catch{}
      if(id!==generation)return false
      scannerCycle=scannerDay(Date.now())
      const service=new RadarBrowserScanner.BrowserScanner(credential,{
        emit:state=>{if(scanner===service)receive(state).catch(()=>{})},record:journal,
        taken:()=>taken,storage:RadarStorage,api,
        strategy:()=>new RadarEngine.DualRegimeStrategy(),
        onAuthError:()=>{if(scanner===service)tokenRejected()}
      })
      scanner=service
      service.start(uri).catch(()=>{})
      return true
    }catch(error){
      if(id!==generation)return false
      if([401,403].includes(error.status))await tokenRejected()
      else{
        current={status:'Could not connect to Upstox',rows:[]}
        tokenNotice=error.status
          ? 'Upstox returned error '+error.status+'. Please try again shortly.'
          : 'Check your internet connection and try again. If it continues, Upstox may be unavailable.'
        nextStart=Date.now()+30000
      }
      return false
    }finally{if(id===generation)starting=null}
  })()
  return starting
}

async function command(action,details={}){
  await setup
  if(action==='openPopup'&&view().status==='Scanner offline'){
    autoConnect=true;nextStart=0
    await chrome.storage.local.set({autoConnect:true});connect()
  }
  if(action==='connectToken'){
    if(!validToken(details.token))return {...view(),warning:'Enter a valid Analytics Token.'}
    autoConnect=true;nextStart=0
    await chrome.storage.local.set({autoConnect:true})
    await connect(details.token,details.remember===true)
  }
  if(action==='retrySaved'){
    autoConnect=true;nextStart=0
    await chrome.storage.local.set({autoConnect:true});connect()
  }
  if(action==='forgetToken'){
    try{
      if(token)await chrome.storage.session.set({analyticsSessionToken:token})
      await RadarStorage.forgetToken();remembered=false;tokenNotice='Saved token removed.'
    }
    catch{tokenNotice='Could not remove the saved token.'}
  }
  if(action==='stopScanner'){
    autoConnect=false;await chrome.storage.local.set({autoConnect:false});stopScanner()
  }
  if(action==='markTaken'||action==='stopTracking'){
    const id=details.id
    if(action==='markTaken'){
      const row=daySignals.get(id)
      if(row&&validShape(row,Date.now())&&istDay(row.at)===istDay(Date.now())&&current.status==='Scanning'&&
        Number.isFinite(row.analysis?.ask)&&row.analysis.ask>0&&/^NSE_FO\|\d+$/.test(row.analysis.option||'')&&!taken[id])
        taken[id]={row,triggered:false}
    }else if(taken[id])delete taken[id]
    await chrome.storage.local.set({taken});scanner?.updateSubscriptions(true)
  }
  if(action==='mute'||action==='unmute'){
    muted=action==='mute'
    warning=''
    await chrome.storage.local.set({muted})
  }
  if(action==='sampleDelayed'){
    if(typeof chrome.windows?.create==='function'||typeof chrome.action?.openPopup==='function'){
      setTimeout(()=>command('sample').catch(()=>{}),1500)
      return {...view(),testScheduled:true}
    }
    action='sample'
  }
  if(action==='sample'){
    const now=Date.now()
    testAt=now
    focusedAlert={at:now,symbol:'DEMO',side:'CALL',example:true,showUntil:now+CARD_SHOW_MS}
    refreshBadge()
    warning=''
    const popup=openSignalPopup()
    try{
      await chrome.notifications.create('sample-'+now,{
        type:'basic',iconUrl:chrome.runtime.getURL('radar128.png'),
        title:'TEST · Momentum Radar',message:'This is a test notification. No trading signal.',
        eventTime:now
      })
      setTimeout(()=>chrome.notifications.clear('sample-'+now),10000)
    }catch{
      // The visible extension card and toolbar badge work independently of Windows banners.
    }
    // Let the test action demonstrate the same Chrome popup path.
    await popup
  }
  if(action==='dismissFocus'){
    if(focusedAlert?.example)testAt=0
    focusedAlert=null
    refreshBadge()
  }
  if(action==='dismissTest'){
    testAt=0
    if(focusedAlert?.example)focusedAlert=null
    refreshBadge()
  }
  const state=view()
  if(state.test){
    const open=await chrome.notifications.getAll()
    state.testCount=Object.keys(open).filter(id=>id.startsWith('sample-')).length
  }
  return state
}

chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if(sender.id!==chrome.runtime.id||typeof sender.url!=='string')return
  const popup=['popup.html','popup.html?alert=1'].some(page=>sender.url===chrome.runtime.getURL(page))
  const chart=sender.url.startsWith(chrome.runtime.getURL('chart.html?'))
  if(chart&&msg.action==='kiteChart'){
    RadarKite.resolveKite(msg.request,RadarMarket.dayOf(Date.now())).then(respond).catch(()=>respond({error:'Chart unavailable.'}))
    return true
  }
  if(!popup)return
  command(msg.action,msg).then(respond).catch(()=>respond({status:'Scanner offline',rows:[],warning:'Could not read alerts.'}))
  return true
})
chrome.runtime.onConnect?.addListener(port=>{
  const sender=port.sender
  if(port.name!=='upstox-option-chart'||sender?.id!==chrome.runtime.id||
    !sender.url?.startsWith(chrome.runtime.getURL('upstox-chart.html?'))){port.disconnect();return}
  let requested=false
  port.onMessage.addListener(async request=>{
    if(requested)return
    requested=true;await setup
    if(!scanner?.engine){port.postMessage({error:'Scanner is connecting. Please retry shortly.'});return}
    await scanner.addChart(port,request)
  })
})
chrome.alarms.onAlarm.addListener(alarm=>{
  if(alarm.name!=='reconnect')return
  refreshBadge()
  if(autoConnect&&scanner&&scannerCycle!==scannerDay(Date.now())){stopScanner();nextStart=0}
  if(autoConnect&&!scanner)connect()
  else if(autoConnect&&current.status==='Scanner startup failed'){nextStart=0;connect()}
  else scanner?.tick().catch(()=>{})
})
async function start(){
  await setup
  if(!await chrome.alarms.get('reconnect'))await chrome.alarms.create('reconnect',{periodInMinutes:0.5})
  if(autoConnect)connect()
}
chrome.runtime.onStartup.addListener(start)
chrome.runtime.onInstalled.addListener(start)
start()
