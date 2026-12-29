const $=id=>document.getElementById(id)
const params=new URLSearchParams(location.search)
const request=Object.fromEntries(['option','expiry','strike','side'].map(k=>[k,params.get(k)]))
const signalAt=Number(params.get('at'))
const minute=60000
const formatTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'})
const formatSeconds=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const money=n=>Number.isFinite(n)?'₹'+n.toFixed(2):'—'
const canvas=$('plot'),ctx=canvas.getContext('2d'),candles=new Map()
let socket,connected=false,live=null,historyAt=0,historyError='',range=60,hover=null

function merge(bars){
  for(const bar of bars||[]){
    if(Array.isArray(bar)&&bar.length===6&&bar.every(Number.isFinite))candles.set(bar[0],bar)
  }
}

function refreshStatus(){
  if(!connected)return
  const recent=live&&Date.now()-live.received<10000
  $('status').textContent=recent?'Live feed':'Waiting for fresh trade data'
  $('history-status').textContent=historyError||(historyAt?'Candles updated '+formatSeconds.format(historyAt)+' IST':'Loading today’s candles…')
}

function connect(){
  $('status').textContent='Connecting to Upstox…'
  $('retry').hidden=true
  if(socket)try{socket.disconnect()}catch{}
  const ws=socket=chrome.runtime.connect({name:'upstox-option-chart'})
  connected=true
  function fail(message){
    if(ws!==socket)return
    connected=false
    $('status').textContent=message
    $('retry').hidden=false
  }
  ws.onMessage.addListener(data=>{
    if(ws!==socket)return
    try{
      if(data.error){fail(data.error);ws.disconnect();return}
      if(data.contract){
        const c=data.contract
        $('contract').textContent=c.symbol+' '+c.strike+' '+c.side
        $('expiry').textContent='Expiry '+new Date(c.expiry+'T00:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'})
      }
      if(data.history){
        merge(data.history)
        historyAt=data.historyAt
        historyError=''
      }
      if(data.historyError)historyError=data.historyError
      if(data.live){
        live=data.live
        merge(live.bars)
        $('price').textContent=money(live.price)
        $('trade-time').textContent='Last trade '+formatSeconds.format(live.tradeAt)+' IST'
      }
      refreshStatus()
      draw()
    }catch{fail('Could not read chart data.');ws.disconnect()}
  })
  ws.onDisconnect.addListener(()=>{
    if(ws===socket&&connected)fail('Live connection closed')
  })
  ws.postMessage(request)
}

function draw(){
  const {width,height}=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1
  const w=Math.floor(width),h=Math.floor(height)
  if(!w||!h)return
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)
  ctx.setTransform(dpr,0,0,dpr,0,0)
  ctx.clearRect(0,0,w,h)
  const all=[...candles.values()].sort((a,b)=>a[0]-b[0])
  if(!all.length){
    ctx.fillStyle='#71748b';ctx.font='14px Segoe UI';ctx.textAlign='center'
    ctx.fillText('Waiting for option candles…',w/2,h/2)
    return
  }
  const last=Math.max(all.at(-1)[0],live?Math.floor(live.tradeAt/minute)*minute:0)
  const first=range?Math.max(all[0][0],last-(range-1)*minute):all[0][0]
  const rows=all.filter(b=>b[0]>=first)
  if(!rows.length)return
  const left=12,right=w-76,top=15,bottom=h-28,priceBottom=Math.round(h*.76),volumeTop=priceBottom+18
  const high=Math.max(...rows.map(b=>b[2]),live?.price||0)
  const low=Math.min(...rows.map(b=>b[3]),live?.price||Infinity)
  const padding=Math.max((high-low)*.08,high*.008)
  const yMax=high+padding,yMin=Math.max(0,low-padding)
  const maxVolume=Math.max(1,...rows.map(b=>b[5]))
  const slots=Math.max(1,(last-first)/minute+1),step=(right-left)/slots
  const x=t=>left+(t-first)/minute*step+step/2
  const y=p=>top+(yMax-p)/(yMax-yMin)*(priceBottom-top)
  ctx.font='12px Segoe UI';ctx.lineWidth=1;ctx.textAlign='left'
  for(let i=0;i<=5;i++){
    const p=yMax-(yMax-yMin)*i/5,py=y(p)
    ctx.strokeStyle='#ebedf3';ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke()
    ctx.fillStyle='#666b82';ctx.fillText(money(p),right+8,py+4)
  }
  ctx.strokeStyle='#dfe2ed';ctx.beginPath();ctx.moveTo(left,priceBottom);ctx.lineTo(right,priceBottom);ctx.stroke()
  const tickEvery=Math.max(5,Math.ceil(slots/7/5)*5)
  for(let i=0;i<slots;i+=tickEvery){
    const t=first+i*minute,px=x(t)
    ctx.strokeStyle='#f0f1f5';ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke()
    ctx.fillStyle='#666b82';ctx.textAlign='center';ctx.fillText(formatTime.format(t),px,h-7)
  }
  const candleWidth=Math.max(1,Math.min(step*.65,13))
  for(const bar of rows){
    const [t,o,hi,lo,c,v]=bar,px=x(t),color=c>=o?'#16866b':'#d54b57'
    ctx.strokeStyle=color;ctx.fillStyle=color;ctx.beginPath()
    ctx.moveTo(px,y(hi));ctx.lineTo(px,y(lo));ctx.stroke()
    ctx.fillRect(px-candleWidth/2,Math.min(y(o),y(c)),candleWidth,Math.max(1,Math.abs(y(o)-y(c))))
    ctx.globalAlpha=.45
    const vh=(bottom-volumeTop)*v/maxVolume
    ctx.fillRect(px-candleWidth/2,bottom-vh,candleWidth,vh)
    ctx.globalAlpha=1
  }
  ctx.fillStyle='#666b82';ctx.textAlign='left';ctx.fillText('Volume',right+8,volumeTop+8)
  if(live){
    const py=y(live.price)
    ctx.setLineDash([4,4]);ctx.strokeStyle='#583ecd';ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();ctx.setLineDash([])
    ctx.fillStyle='#583ecd';ctx.fillRect(right,py-11,76,22)
    ctx.fillStyle='#fff';ctx.fillText(money(live.price),right+5,py+4)
  }
  if(signalAt>=first&&signalAt<last+minute){
    const px=x(Math.floor(signalAt/minute)*minute)
    ctx.strokeStyle='#8a6bf2';ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();ctx.setLineDash([])
    ctx.fillStyle='#583ecd';ctx.fillText('Signal',Math.min(px+4,right-40),top+10)
  }
  if(hover&&hover.x>=left&&hover.x<=right){
    const t=first+Math.floor((hover.x-left)/step)*minute
    const bar=candles.get(t)
    if(bar){
      const px=x(t)
      ctx.strokeStyle='#a0a3b6';ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();ctx.setLineDash([])
      $('ohlc').textContent=formatTime.format(t)+' · O '+money(bar[1])+'  H '+money(bar[2])+'  L '+money(bar[3])+'  C '+money(bar[4])+'  Vol '+bar[5].toLocaleString('en-IN')
    }
  }
}

for(const button of document.querySelectorAll('[data-range]')){
  button.onclick=()=>{
    range=Number(button.dataset.range);hover=null
    for(const other of document.querySelectorAll('[data-range]')){
      const selected=other===button
      other.classList.toggle('selected',selected);other.setAttribute('aria-pressed',String(selected))
    }
    draw()
  }
}
canvas.onpointermove=event=>{
  const rect=canvas.getBoundingClientRect()
  hover={x:event.clientX-rect.left};draw()
}
canvas.onpointerleave=()=>{hover=null;$('ohlc').textContent='Hover a candle for OHLC and volume';draw()}
new ResizeObserver(draw).observe(canvas)
$('retry').onclick=connect
setInterval(refreshStatus,1000)
connect()
