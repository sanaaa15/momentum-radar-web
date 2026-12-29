const statusText=document.getElementById('status')
const retry=document.getElementById('retry')
const params=new URLSearchParams(location.search)
const request=Object.fromEntries(['option','expiry','strike','side'].map(k=>[k,params.get(k)]))

async function openOptionChart(){
  statusText.textContent='Opening the exact option contract…'
  retry.hidden=true
  function fail(message){
    statusText.textContent=message
    retry.hidden=false
  }
  try{
      const result=await chrome.runtime.sendMessage({action:'kiteChart',request})
      if(!result.url){fail(result.error||'Option chart unavailable.');return}
      const url=new URL(result.url)
      if(url.origin!=='https://kite.zerodha.com'||url.username||url.password||
        !/^\/chart\/web\/tvc\/NFO-OPT\/[^/]+\/\d+$/.test(url.pathname)||url.search||url.hash){
        throw Error('Invalid chart link')
      }
      location.replace(url.href)
  }catch{fail('Option chart unavailable. Please retry.')}
}

retry.onclick=openOptionChart
openOptionChart()
