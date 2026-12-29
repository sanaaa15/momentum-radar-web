const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')

function runWorker(ctx,overrides={}){
  Object.assign(ctx,{importScripts(){},RadarStorage:{readToken:async()=>null,journalRows:async()=>{},
    rememberToken:async()=>{},forgetToken:async()=>{}},RadarMarket:{dayOf:ms=>new Date(ms+19800000).toISOString().slice(0,10)},
    RadarKite:{resolveKite:async()=>({error:'Unavailable'})},...overrides})
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../chrome-extension/worker.js'),'utf8'),ctx)
}

test('one notification per fresh CALL or PUT, no headline repeats or stale alerts', async()=>{
  const messages=[]
  const event={addListener(){}}
  const chrome={
    storage:{local:{get:async()=>({}),set:async()=>{}}},
    alarms:{onAlarm:event,get:async()=>true},
    runtime:{onMessage:event,onStartup:event,onInstalled:event,getURL:p=>p},
    notifications:{create:async(id,msg)=>messages.push(msg.title),clear:async()=>{}}
  }
  const ctx=vm.createContext({chrome,setTimeout(){},clearTimeout(){},AbortSignal,fetch:async()=>({ok:false})})
  runWorker(ctx)
  const now=Date.now(), signal={symbol:'DEMO',at:now,until:now+3000,volume:2,side:'CALL'}
  const send=(...rows)=>ctx.receive({now,status:'Scanning',rows})
  await send(signal)
  await send({...signal,article:{title:'Example'}})
  await send({...signal,side:'PUT'})
  await send({...signal,side:'OTHER'},{...signal,symbol:'STALE',at:now-4000},{...signal,symbol:'PAST',until:0})
  await ctx.command('mute')
  await send({...signal,symbol:'MUTED'})
  await ctx.command('unmute')
  await send({...signal,symbol:'MUTED'})
  assert.deepEqual(messages,['CALL · DEMO','PUT · DEMO'])
})

test('brief notification runs once and summary remains visible throughout the day', async()=>{
  const saved={}, banners=[], event={addListener(){}}
  const at=Date.parse('2026-12-22T08:30:00+05:30')
  let now=at-1
  const chrome={
    storage:{local:{get:async()=>saved,set:async data=>Object.assign(saved,data)}},
    alarms:{onAlarm:event,get:async()=>true},
    runtime:{onMessage:event,onStartup:event,onInstalled:event,getURL:p=>p},
    notifications:{create:async(id,msg)=>banners.push([id,msg.message])}
  }
  const boot=()=>{
    const ctx=vm.createContext({chrome,Date:class extends Date{static now(){return now}},
      setTimeout(){},clearTimeout(){},AbortSignal,fetch:async()=>({ok:false})})
    runWorker(ctx)
    return ctx
  }
  let worker=boot()
  const send=(t=at)=>worker.receive({now,rows:[],status:'Pre-market',
    brief:{at:t,message:'Morning example',lines:['A','B','C','D']}})
  await send()
  assert.equal(banners.length,0)
  now=at
  await Promise.all([send(),send()])
  worker=boot()
  now+=15000
  await send()
  assert.equal(worker.view().brief.at,at)
  now=at+2700000
  await worker.receive({now,rows:[],status:'Scanning'})
  assert.equal(worker.view().brief.at,at)
  assert.equal(banners.length,1)
  now=at+86400000
  await worker.command('mute')
  await send(now)
  await worker.command('unmute')
  await send(now)
  assert.deepEqual(banners,[['brief-'+at,'Morning example']])
})
test('popup passes the token only to the extension worker and immediately clears the field',async()=>{
  const nodes=new Map(),sent=[]
  const doc={getElementById(id){
    if(!nodes.has(id))nodes.set(id,{value:'',replaceChildren(){},hidden:false,textContent:''})
    return nodes.get(id)
  }}
  const chrome={runtime:{sendMessage:async msg=>{sent.push(msg);return {status:'Token required',rows:[],tokenVault:true}}}}
  const ctx=vm.createContext({document:doc,chrome,setInterval(){}})
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../chrome-extension/popup.js'),'utf8'),ctx)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(doc.getElementById('token-form').hidden,false)
  doc.getElementById('token').value='test-only-placeholder'
  doc.getElementById('remember-token').checked=true
  doc.getElementById('token-form').onsubmit({preventDefault(){}})
  assert.equal(doc.getElementById('token').value,'')
  assert.equal(sent.at(-1).action,'connectToken')
  assert.equal(sent.at(-1).token,'test-only-placeholder')
  assert.equal(sent.at(-1).remember,true)
})
test('saved browser token starts the scanner automatically, and next day refreshes it',async()=>{
  let now=Date.parse('2026-12-23T20:00:00+05:30'),alarm,starts=0,stops=0
  const event={addListener(){}}
  const chrome={storage:{local:{get:async()=>({}),set:async()=>{}},session:{get:async()=>({}),set:async()=>{}}},
    alarms:{onAlarm:{addListener:fn=>{alarm=fn}},get:async()=>true},
    runtime:{onMessage:event,onStartup:event,onInstalled:event,getURL:p=>p}}
  class Api{async authorize(){return 'wss://ws.upstox.com/test'}}
  class Scanner{constructor(token,config){this.config=config;this.engine={}} async start(){starts++} stop(){stops++} async tick(){} updateSubscriptions(){}}
  const ctx=vm.createContext({chrome,Date:class extends Date{static now(){return now}},setTimeout(){},clearTimeout(){}})
  runWorker(ctx,{RadarStorage:{readToken:async()=>'saved-placeholder',journalRows:async()=>{}},RadarMarket:{UpstoxApi:Api},RadarBrowserScanner:{BrowserScanner:Scanner}})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(starts,1)
  assert.equal(ctx.view().remembered,true)
  now=Date.parse('2026-12-24T08:00:00+05:30');alarm({name:'reconnect'})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(stops,1);assert.equal(starts,2)
  await ctx.command('stopScanner')
  assert.equal(stops,2);assert.equal(ctx.view().nativeRunning,false)
})
test('pending briefing updates silently and sends completed summary after an earlier empty notice', async()=>{
  const at=Date.parse('2026-12-22T08:30:00+05:30')
  const saved={lastBrief:at}, banners=[], event={addListener(){}}
  const chrome={
    storage:{local:{get:async()=>saved,set:async data=>Object.assign(saved,data)}},
    alarms:{onAlarm:event,get:async()=>true},
    runtime:{onMessage:event,onStartup:event,onInstalled:event,getURL:p=>p},
    notifications:{create:async(id,msg)=>banners.push(msg.message)}
  }
  const ctx=vm.createContext({chrome,Date:class extends Date{static now(){return at}},setTimeout(){},clearTimeout(){},AbortSignal,fetch:async()=>({ok:false})})
  runWorker(ctx)
  const send=(pending,ready)=>ctx.receive({now:at,rows:[],status:'Pre-market',
    brief:{at,message:'22 Dec: 51 up',lines:['22 Dec: 51 up','Top gainers: ABC +2%','Watch today: DEF 2x','Coverage: 3/3 stocks'],pending,ready}})
  await send(true,false)
  assert.equal(banners.length,0)
  await send(false,true)
  await send(false,true)
  assert.deepEqual(banners,['22 Dec: 51 up'])
  assert.equal(saved.lastReadyBrief,at)
})
test('test notification works while connected without changing live state', async()=>{
  const event={addListener(){}}
  const messages=[],badges=[],opened=[]
  const chrome={
    storage:{local:{get:async()=>({}),set:async()=>{}}},
    alarms:{onAlarm:event,get:async()=>true},
    runtime:{onMessage:event,onStartup:event,onInstalled:event,getURL:p=>p},
    notifications:{create:async(id,msg)=>messages.push(msg.title),clear:async()=>{}},
    action:{setBadgeText:async({text})=>badges.push(text),setBadgeBackgroundColor:async()=>{},
      openPopup:async()=>opened.push(true)}
  }
  const ctx=vm.createContext({chrome,setTimeout(){},clearTimeout(){},AbortSignal,fetch:async()=>({ok:false})})
  runWorker(ctx)
  const now=Date.now()
  await ctx.receive({now,status:'Scanning',rows:[]})
  const result=await ctx.command('sample')
  assert.equal(result.status,'Scanning')
  assert.equal(result.rows.length,0)
  assert.ok(result.testAt>0)
  assert.equal(result.focusedAlert.example,true)
  assert.equal(result.focusedAlert.showUntil-result.testAt,60000)
  assert.equal(result.focusedAlert.symbol,'DEMO')
  assert.equal(badges.at(-1),'TEST')
  assert.deepEqual(messages,['TEST · Momentum Radar'])
  assert.equal(opened.length,1)
  await ctx.command('dismissTest')
  assert.equal(ctx.view().testAt,0)
  assert.equal(badges.at(-1),'')
  await ctx.receive({now,status:'Scanning',rows:[{side:'CALL',symbol:'DEMO',at:now,until:now+3000,volume:2}]})
  assert.equal(badges.at(-1),'CALL')
  assert.equal(opened.length,2)
  assert.equal(ctx.view().focusedAlert.example,false)
  await ctx.command('dismissFocus')
  assert.equal(ctx.view().focusedAlert,null)
  assert.equal(ctx.view().rows.length,1)
  await ctx.receive({now,status:'Scanning',rows:[{side:'CALL',symbol:'DEMO',at:now,until:now+3000,volume:2}]})
  assert.equal(opened.length,2)
})

test('automatic alert opens and reuses a standalone Chrome card',async()=>{
  const event={addListener(){}}
  const created=[],refocused=[],toolbar=[],banners=[]
  let onRemoved
  const chrome={
    storage:{local:{get:async()=>({}),set:async()=>{}}},
    alarms:{onAlarm:event,get:async()=>true},
    runtime:{id:'radar',onMessage:event,onStartup:event,onInstalled:event,getURL:p=>'chrome-extension://radar/'+p},
    notifications:{create:async(id,msg)=>banners.push(msg.title),clear:async()=>{}},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},openPopup:async()=>toolbar.push(1)},
    windows:{
      create:async options=>{created.push(options);return {id:123}},
      update:async(id,options)=>{refocused.push([id,options]);return {id}},
      onRemoved:{addListener(fn){onRemoved=fn}}
    }
  }
  const ctx=vm.createContext({chrome,setTimeout(){},clearTimeout(){},AbortSignal,fetch:async()=>({ok:false})})
  runWorker(ctx)
  await ctx.command('sample')
  assert.equal(created.length,1)
  assert.equal(created[0].url,'chrome-extension://radar/popup.html?alert=1')
  assert.equal(created[0].type,'popup')
  assert.equal(created[0].focused,true)
  const now=Date.now()
  await ctx.receive({now,status:'Scanning',rows:[{symbol:'TEST',side:'PUT',at:now,until:now+3000,volume:5}]})
  assert.equal(created.length,1)
  assert.equal(refocused.length,1)
  assert.equal(refocused[0][0],123)
  assert.equal(ctx.view().focusedAlert.symbol,'TEST')
  assert.equal(toolbar.length,0)
  assert.equal(banners.length,2)
  onRemoved(123)
  await ctx.command('sample')
  assert.equal(created.length,2)
  chrome.windows.create=async()=>{throw Error('window unavailable')}
  onRemoved(123)
  await ctx.command('sample')
  assert.equal(toolbar.length,1)
  assert.equal(ctx.view().warning,'')
})
test('signal analysis links to the same exact option on Upstox and Zerodha', async()=>{
  const nodes=new Map()
  function node(tag){return {tag,value:'',hidden:false,textContent:'',children:[],append(x){this.children.push(x)},replaceChildren(){this.children=[]}}}
  const doc={createElement:node,getElementById(id){if(!nodes.has(id))nodes.set(id,node(id));return nodes.get(id)}}
  const chrome={runtime:{sendMessage:async()=>({status:'Scanner offline',rows:[]})}}
  const ctx=vm.createContext({document:doc,chrome,URLSearchParams,setInterval(){}})
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../chrome-extension/popup.js'),'utf8'),ctx)
  await new Promise(resolve=>setImmediate(resolve))
  const parent=node('div')
  ctx.showAnalysis(parent,{symbol:'KEI',side:'PUT',at:123,analysis:{option:'NSE_FO|123456',strike:3600,expiry:'2026-12-29',lot:150,bid:62.8,ask:63.65,spread:.01344,close:3607.9,vwap:3633.3,ema5:3618.15,ema13:3625.69,body:-1,atr:6.274}})
  const flatten=n=>[n,...n.children.flatMap(flatten)]
  const rendered=flatten(parent)
  const links=rendered.filter(n=>n.tag==='a')
  assert.equal(links.length,2)
  assert.equal(links[0].textContent,'Upstox option chart')
  assert.equal(links[0].href,'upstox-chart.html?option=NSE_FO%7C123456&expiry=2026-12-29&strike=3600&side=PE&at=123')
  assert.equal(links[1].textContent,'Zerodha option chart')
  assert.equal(links[1].href,'chart.html?option=NSE_FO%7C123456&expiry=2026-12-29&strike=3600&side=PE')
  assert.ok(rendered.some(n=>n.textContent.includes('Bearish candle body 100%')))
  assert.ok(rendered.some(n=>n.textContent.includes('bid ₹62.80')))
})

test('chart resolver navigates only to a verified Zerodha chart URL',async()=>{
  const elements={status:{},retry:{}},navigated=[]
  let response={url:'https://example.org/chart'}
  const chrome={runtime:{sendMessage:async msg=>{assert.equal(msg.request.option,'NSE_FO|147231');return response}}}
  const location={search:'?option=NSE_FO%7C147231&expiry=2026-12-29&strike=160&side=CE',replace:url=>navigated.push(url)}
  const ctx=vm.createContext({document:{getElementById:key=>elements[key]},location,chrome,URL,URLSearchParams})
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../chrome-extension/chart.js'),'utf8'),ctx)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(navigated.length,0);assert.equal(elements.retry.hidden,false)
  const url='https://kite.zerodha.com/chart/web/tvc/NFO-OPT/TATASTEEL26DEC160CE/37691138'
  response={url};await elements.retry.onclick()
  assert.deepEqual(navigated,[url])
})
test('day history preserves older alerts without triggering a popup',async()=>{
  const event={addListener(){}}
  const popups=[]
  const chrome={
    storage:{local:{get:async()=>({}),set:async()=>{}}},
    alarms:{onAlarm:event,get:async()=>true},
    runtime:{onMessage:event,onStartup:event,onInstalled:event,getURL:p=>p},
    notifications:{create:async()=>{},clear:async()=>{}},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},openPopup:async()=>popups.push(1)}
  }
  const now=Date.parse('2026-12-23T10:00:00+05:30')
  const ctx=vm.createContext({chrome,Date:class extends Date{static now(){return now}},setTimeout(){},clearTimeout(){},AbortSignal,fetch:async()=>({ok:false})})
  runWorker(ctx)
  const history={symbol:'DEMO',side:'PUT',at:now-600000,until:0,volume:3,analysis:{strike:100}}
  ctx.rememberRows([history],now)
  await ctx.receive({now,status:'Scanning',rows:[]})
  const state=ctx.view()
  assert.equal(state.rows.length,0)
  assert.equal(state.dayRows.length,1)
  assert.equal(state.dayRows[0].analysis.strike,100)
  assert.equal(popups.length,0)
})

test('only signals marked Taken can create a premium risk alert',async()=>{
  const event={addListener(){}}
  const sent=[],banners=[],popups=[]
  class FakeSocket{
    constructor(url){
      this.url=url
      if(url.endsWith('/tracking'))queueMicrotask(()=>this.onopen?.())
    }
    send(payload){
      sent.push(JSON.parse(payload))
      queueMicrotask(()=>this.onmessage?.({data:'{"ok":true}'}))
    }
    close(){this.onclose?.()}
  }
  const chrome={
    storage:{local:{get:async()=>({}),set:async()=>{}}},
    alarms:{onAlarm:event,get:async()=>true},
    runtime:{onMessage:event,onStartup:event,onInstalled:event,getURL:p=>p},
    notifications:{create:async(id,msg)=>banners.push(msg.title),clear:async()=>{}},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},openPopup:async()=>popups.push(1)}
  }
  const ctx=vm.createContext({chrome,WebSocket:FakeSocket,setTimeout(){},clearTimeout(){},
    AbortSignal,fetch:async()=>({ok:false})})
  runWorker(ctx)
  const now=Date.now(),row={symbol:'DEMO',side:'CALL',at:now,until:now+3000,volume:5,
    analysis:{option:'NSE_FO|147231',strike:160,expiry:'2026-12-29',ask:10}}
  const id='DEMO-CALL-'+now
  const risk={id,at:now,bid:9.5,reference:10,drop:5}
  await ctx.receive({now,status:'Scanning',rows:[row],risks:[risk]})
  assert.deepEqual(banners,['CALL · DEMO'])
  await ctx.command('markTaken',{id})
  assert.equal(ctx.view().taken[id].row.analysis.ask,10)
  await ctx.receive({now,status:'Scanning',rows:[row],risks:[risk],tracked:[{id,triggered:true}]})
  assert.equal(ctx.view().focusedAlert.risk.drop,5)
  assert.equal(ctx.view().taken[id].triggered,true)
  await ctx.receive({now,status:'Scanning',rows:[row],risks:[risk]})
  assert.deepEqual(banners,['CALL · DEMO','RISK · DEMO CALL'])
  await ctx.command('stopTracking',{id})
  assert.equal(ctx.view().taken[id],undefined)
})

test('fresh paper exits produce one clearly labelled alert and card',async()=>{
  const event={addListener(){}},messages=[],popups=[]
  const chrome={
    storage:{local:{get:async()=>({}),set:async()=>{}}},
    alarms:{onAlarm:event,get:async()=>true},
    runtime:{onMessage:event,onStartup:event,onInstalled:event,getURL:p=>p},
    notifications:{create:async(id,msg)=>messages.push(msg),clear:async()=>{}},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},openPopup:async()=>popups.push(1)}
  }
  const ctx=vm.createContext({chrome,setTimeout(){},clearTimeout(){}})
  runWorker(ctx)
  const now=Date.now(),row={symbol:'DEMO',side:'CALL',at:now-60000,until:0,volume:5,
    analysis:{option:'NSE_FO|123'}}
  ctx.rememberRows([row],now)
  const exit={symbol:'DEMO',side:'CALL',signalAt:row.at,option:row.analysis.option,at:now,reason:'STOP'}
  await ctx.receive({now,status:'Scanning',rows:[],exits:[exit]})
  await ctx.receive({now,status:'Scanning',rows:[],exits:[exit]})
  assert.equal(messages.length,1)
  assert.equal(messages[0].title,'PAPER EXIT · DEMO CALL')
  assert.equal(ctx.view().focusedAlert.paperExit.label,'Stop reached')
  assert.equal(popups.length,1)
})
