(() => {
  let cachedDay=null,contracts=null,loading=null
  function csvRow(line){
    const cells=[];let cell='',quoted=false
    for(let i=0;i<line.length;i++){
      const c=line[i]
      if(c==='"'){
        if(quoted&&line[i+1]==='"'){cell+='"';i++}else quoted=!quoted
      }else if(c===','&&!quoted){cells.push(cell);cell=''}
      else cell+=c
    }
    cells.push(cell);return cells
  }
  function parseKiteMaster(text){
    const result=new Map()
    const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/)
    const columns=csvRow(lines.shift()||'')
    for(const line of lines){
      const fields=csvRow(line)
      const row=Object.fromEntries(columns.map((key,i)=>[key,fields[i]]))
      if(row.segment!=='NFO-OPT'||!['CE','PE'].includes(row.instrument_type)||
        !/^\d+$/.test(row.exchange_token||'')||!/^\d+$/.test(row.instrument_token||'')||
        !/^[A-Z0-9&.\-]+$/.test(row.tradingsymbol||'')||!Number.isFinite(Number(row.strike)))continue
      const id=[row.exchange_token,row.expiry,Number(row.strike),row.instrument_type].join('|')
      result.set(id,'https://kite.zerodha.com/chart/web/tvc/NFO-OPT/'+encodeURIComponent(row.tradingsymbol)+'/'+row.instrument_token)
    }
    if(!result.size)throw Error('Instrument list unavailable')
    return result
  }
  async function load(day,fetcher){
    if(cachedDay===day&&contracts)return contracts
    if(!loading)loading=(async()=>{
      const response=await fetcher('https://api.kite.trade/instruments/NFO',{
        credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000),cache:'no-store'})
      if(!response.ok)throw Error('Instrument list unavailable')
      contracts=parseKiteMaster(await response.text())
      cachedDay=day
      return contracts
    })().finally(()=>{loading=null})
    return loading
  }
  async function resolveKite(request,day,fetcher=fetch){
    const match=/^NSE_FO\|(\d+)$/.exec(request?.option||'')
    if(!match||!/^\d{4}-\d{2}-\d{2}$/.test(request.expiry||'')||request.expiry<day||
      !['CE','PE'].includes(request.side)||!Number.isFinite(Number(request.strike))||Number(request.strike)<=0)
      return {error:'Invalid or expired option contract.'}
    try{
      const map=await load(day,fetcher)
      const url=map.get([match[1],request.expiry,Number(request.strike),request.side].join('|'))
      return url?{url}:{error:'This exact option is unavailable in Zerodha.'}
    }catch{return {error:'Zerodha instrument list unavailable. Please retry.'}}
  }
  globalThis.RadarKite={parseKiteMaster,resolveKite}
  if(typeof module!=='undefined')module.exports=globalThis.RadarKite
})()
