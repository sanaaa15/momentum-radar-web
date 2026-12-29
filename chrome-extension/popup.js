const $=id=>document.getElementById(id)
const time=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'})
function add(parent,tag,text,cls=''){
  const el=document.createElement(tag)
  el.textContent=text
  el.className=cls
  parent.append(el)
  return el
}
const money=n=>Number.isFinite(n)?'₹'+n.toFixed(2):'—'
const signalId=r=>[r.symbol,r.side,r.signalAt||r.at].join('-')
function volumeLabel(r){
  const basis=r.baselineType==='opening'||r.baselineType==='historical'?'historical same-minute volume':
    r.baselineType==='rolling'?'previous 20-bar average':(r.baselineBars||15)+'-minute average'
  return r.volume+'× '+basis
}

function showTracking(parent,r,data){
  if(r.example||!Number.isFinite(r.analysis?.ask)||r.analysis.ask<=0||
    !/^NSE_FO\|\d+$/.test(r.analysis.option||''))return
  const id=signalId(r),item=data.taken?.[id]
  const box=add(parent,'div','','tracking-control')
  const button=add(box,'button',item?'Stop monitoring':'Taken','tracking-button')
  button.type='button'
  button.disabled=!item&&data.status!=='Scanning'
  button.onclick=()=>update(item?'stopTracking':'markTaken',{id})
  if(item){
    add(box,'small',item.triggered?'5% dip alert sent':
      (data.trackingReady?'Monitoring':'Connecting monitor…')+' · bid alert at '+money(r.analysis.ask*.95))
  }else{
    add(box,'small',button.disabled?'Available during live scanning':'Monitor a 5% premium drop')
  }
}
function optionChartLink(parent,analysis,side,at){
  if(!/^NSE_FO\|\d+$/.test(analysis.option||'')){
    add(parent,'small','Option chart unavailable')
    return
  }
  const query=new URLSearchParams({option:analysis.option,expiry:analysis.expiry,
    strike:String(analysis.strike),side})
  for(const [label,path] of [['Upstox option chart','upstox-chart.html'],['Zerodha option chart','chart.html']]){
    const link=add(parent,'a',label,'chart-link')
    link.href=path+'?'+query.toString()+(path==='upstox-chart.html'?'&at='+encodeURIComponent(at):'')
    link.target='_blank'
    link.rel='noopener noreferrer'
  }
}
function showAnalysis(parent,r){
  const a=r.analysis
  const box=add(parent,'div','','signal-analysis')
  if(a && Number.isFinite(a.strike) && /^\d{4}-\d{2}-\d{2}$/.test(a.expiry)){
    const contractType=r.side==='CALL'?'CE':'PE'
    const expiry=new Date(a.expiry+'T00:00:00Z')
    const expiryLabel=Number.isFinite(expiry.getTime())?expiry.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}):a.expiry
    add(box,'strong',a.strike+' '+contractType+' · '+expiryLabel,'contract')
    add(box,'small','At signal: bid '+money(a.bid)+' · ask '+money(a.ask)+' · spread '+(Number.isFinite(a.spread)?(a.spread*100).toFixed(2)+'%':'—'))
    if(Number.isFinite(a.lot))add(box,'small','Lot '+a.lot+(a.futureExpiry?' · Futures expiry '+a.futureExpiry:''))
    const levels=add(box,'div','','analysis-levels')
    add(levels,'span','Futures close '+money(a.close))
    add(levels,'span','VWAP '+money(a.vwap))
    add(levels,'span','EMA 5 '+money(a.ema5))
    add(levels,'span','EMA 13 '+money(a.ema13))
    if(Number.isFinite(a.body)){
      add(box,'small',(a.body<0?'Bearish':'Bullish')+' candle body '+Math.round(Math.abs(a.body)*100)+'% · ATR '+money(a.atr))
    }
    const links=add(box,'div','','chart-links')
    optionChartLink(links,a,contractType,r.signalAt||r.at)
  }else{
    add(box,'small','Option chart unavailable')
  }
}
let signature='',muted=false,seq=0
const tokenStates=['Token required','Token rejected','Authorization unavailable','Could not connect to Upstox','Scanner startup failed']
let submitting=false
let vaultAvailable=false
let displayedKey='', displayedDelay=''
let historyLimit=50
const isAlertWindow=typeof location!=='undefined'&&location.search==='?alert=1'
let showDashboard=false
async function closeCard(){
  if(isAlertWindow){
    try{
      const tab=await chrome.tabs.getCurrent()
      if(Number.isInteger(tab?.id)){
        await chrome.tabs.remove(tab.id)
        return
      }
    }catch{}
  }
  window.close()
}

if(isAlertWindow)document.body.classList.add('alert-window')

function render(data){
  const now=Date.now()
  const key=JSON.stringify([data,data.rows.map(r=>r.until>now)])
  if(key===signature)return
  signature=key
  const focus=data.focusedAlert
  if(isAlertWindow&&!showDashboard&&!focus){
    closeCard()
    return
  }
  $('signal-only').hidden=!focus
  $('dashboard').hidden=!!focus
  if(focus){
    const focusKey=[focus.symbol,focus.side,focus.at].join('-')
    if(displayedKey!==focusKey){
      displayedKey=focusKey
      displayedDelay=(Math.max(0,Date.now()-focus.at)/1000).toFixed(2)+'s after '+(focus.example?'test trigger':focus.risk?'risk trigger':focus.paperExit?'exit decision':'signal decision')
    }
    $('focus-side').textContent=(focus.example?'TEST ':focus.risk?'RISK ':focus.paperExit?'PAPER EXIT ':'')+focus.side
    $('focus-side').className='side '+(focus.risk||focus.paperExit?'risk':focus.side)
    $('focus-symbol').textContent=focus.symbol
    $('focus-time').textContent=time.format(focus.at)
    $('focus-details').textContent=(focus.example?'Sample alert':focus.paperExit?
      focus.paperExit.label+' · simulated position':focus.risk?
      'Premium down '+focus.risk.drop.toFixed(1)+'% · bid '+money(focus.risk.bid)+' vs '+money(focus.risk.reference):
      volumeLabel(focus))+' · '+displayedDelay
    $('focus-analysis').replaceChildren()
    if(!focus.example){
      showAnalysis($('focus-analysis'),focus)
      showTracking($('focus-analysis'),focus,data)
    }
    return
  }
  muted=data.muted
  $('toggle').textContent=muted?'Unmute':'Mute'
  $('state').textContent=data.status
  $('warning').textContent=data.warning||data.tokenNotice||(data.test?'Test only · '+data.testCount+' active Chrome notifications':muted?'Desktop alerts muted':'')
  $('test-alert').hidden=!data.testAt
  if(data.testAt)$('test-time').textContent=time.format(data.testAt)
  const offline=data.status==='Scanner offline'
  const wantsToken=tokenStates.includes(data.status)
  vaultAvailable=data.tokenVault===true
  $('remember-option').hidden=!data.tokenVault
  $('retry-saved').hidden=!wantsToken||!data.remembered
  $('forget-token').hidden=!data.remembered||data.status==='Checking token'
  $('stop-scanner').hidden=!data.nativeRunning||wantsToken||data.status==='Checking token'
  $('token-form').hidden=!wantsToken
  $('connect').disabled=submitting
  if(!wantsToken)$('token').value=''
  const brief=$('brief')
  brief.replaceChildren()
  brief.hidden=!data.brief
  if(data.brief){
    add(brief,'h2','Morning brief · 08:30 IST')
    for(const line of data.brief.lines)add(brief,'p',line)
    if(data.brief.pending)add(brief,'small','Updating as market history arrives…')
  }
  const history=data.dayRows||data.rows
  $('history-heading').textContent='Today’s signals · '+history.length
  $('history-heading').hidden=wantsToken
  $('signal-summary').hidden=wantsToken
  $('signal-summary').textContent='Opening and intraday rule set · Paper trades only'+(history.length?' · Last '+time.format(history[0].at):'')
  $('empty').hidden=history.length>0||wantsToken
  $('heading').textContent=offline?(data.nativeStarting?'Connecting scanner…':'Scanner offline'):data.status==='Market closed'?'Market closed':'Waiting for a signal'
  $('hint').textContent=offline?'Connecting to Upstox…':data.status==='Checking token'?'Connecting to Upstox…':'No qualifying signals have appeared today yet.'
  $('cards').replaceChildren()
  for(const r of history.slice(0,historyLimit)){
    const el=add($('cards'),'article','')
    const row=add(el,'div','','row')
    add(row,'span',r.side,'side '+r.side)
    add(row,'strong',r.symbol)
    add(row,'time',time.format(r.at))
    add(el,'small',(data.test?'Sample':r.until>now?'Fresh quote':'Signal recorded')+' · '+volumeLabel(r))
    showAnalysis(el,r)
    showTracking(el,r,data)
  }
  $('show-more').hidden=history.length<=historyLimit
}
async function update(action='status',details={}){
  const n=++seq
  try{
    const data=await chrome.runtime.sendMessage({action,...details})
    if(n===seq)render(data)
  }catch{render({status:'Scanner offline',rows:[],warning:'Extension unavailable. Reload it in Chrome.'})}
}
$('toggle').onclick=()=>update(muted?'unmute':'mute')
$('sample').onclick=async()=>{
  try{
    const data=await chrome.runtime.sendMessage({action:'sampleDelayed'})
    if(data.testScheduled)await closeCard()
    else render(data)
  }catch{
    $('warning').textContent='Could not send the test. Try again.'
  }
}
$('dismiss-test').onclick=()=>update('dismissTest')
$('dismiss-focus').onclick=async()=>{
  await chrome.runtime.sendMessage({action:'dismissFocus'})
  await closeCard()
}
$('view-scanner').onclick=()=>{
  showDashboard=true
  update('dismissFocus')
}
$('show-more').onclick=()=>{historyLimit+=50;signature='';update()}
$('stop-scanner').onclick=()=>update('stopScanner')
async function sessionRequest(action,details={}){
  if(submitting)return
  submitting=true
  $('connect').disabled=true
  try{
    await update(action,details)
  }finally{
    details.token=''
    submitting=false
    $('connect').disabled=false
    update()
  }
}
$('token-form').onsubmit=event=>{
  event.preventDefault()
  if(submitting)return
  let token=$('token').value.trim()
  $('token').value=''
  if(!token)return
  sessionRequest('connectToken',{token,remember:vaultAvailable&&$('remember-token').checked===true})
  token=''
}
$('retry-saved').onclick=()=>sessionRequest('retrySaved')
$('forget-token').onclick=()=>sessionRequest('forgetToken')
update(isAlertWindow?'status':'openPopup')
setInterval(()=>update(),700)
