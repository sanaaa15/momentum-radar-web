(() => {
 const endpoint='https://momentum-radar-simulation.sanaaa-sumannn.workers.dev', get=id=>document.getElementById(id);
 let token='',timer=null,generation=0,busy=false,running=false;
 function controls(){get('simStart').disabled=!token||busy||running;get('simStop').disabled=!token||busy||!running;get('simDisconnect').disabled=!token}
 function clear(){generation++;token='';running=false;busy=false;clearTimeout(timer);timer=null;get('simToken').value='';get('simRows').replaceChildren();get('simEvents').replaceChildren();controls()}
 function render(data){
  running=data.running;const updated=data.updatedAt?new Date(data.updatedAt).toLocaleTimeString():'no updates yet';get('simStatus').textContent=`${running?'Running':'Stopped'} · step ${data.step} · ${updated}`;
  const rows=(Array.isArray(data.rows)?data.rows:[]).map(row=>{const box=document.createElement('div'), title=document.createElement('strong'), values=document.createElement('span');title.textContent=row.symbol;values.textContent=`Price ${row.price} · Change ${row.change}% · RVOL ${row.rvol}× · ${row.direction||'No direction'}`;box.append(title,values);return box});get('simRows').replaceChildren(...rows);
  const events=(Array.isArray(data.events)?data.events:[]).slice(0,8).map(event=>{const line=document.createElement('p');line.textContent=`Demo ${event.symbol} · ${event.direction} · ${new Date(event.timestamp).toLocaleTimeString()}`;return line});get('simEvents').replaceChildren(...events)
 }
 async function request(path,method='GET'){
  const current=generation;const response=await fetch(endpoint+path,{method,headers:{Authorization:'Bearer '+token},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error(response.status===401?'Invalid simulation token.':`Simulation request failed (${response.status}).`);
  const data=await response.json();if(current!==generation)return false;if(data.mode!=='simulation'||typeof data.running!=='boolean')throw new Error('Invalid simulation response.');render(data);return true
 }
 function schedule(){clearTimeout(timer);if(token)timer=setTimeout(refresh,5000)}
 async function refresh(){if(!token||busy)return;const current=generation;busy=true;controls();try{await request('/status')}catch(error){if(current===generation)get('simStatus').textContent=error.message||'Unable to reach simulation.'}finally{if(current===generation){busy=false;controls();schedule()}}}
 async function action(path){if(!token||busy)return;const current=generation;busy=true;controls();clearTimeout(timer);try{await request(path,'POST')}catch(error){if(current===generation)get('simStatus').textContent=error.message||'Unable to reach simulation.'}finally{if(current===generation){busy=false;controls();schedule()}}}
 get('simConnect').addEventListener('submit',event=>{event.preventDefault();const value=get('simToken').value.trim();clear();if(!/^[A-Za-z0-9_-]{32,256}$/.test(value)){get('simStatus').textContent='Enter a valid simulation token.';return}token=value;controls();refresh()});
 get('simStart').addEventListener('click',()=>action('/start'));get('simStop').addEventListener('click',()=>action('/stop'));get('simDisconnect').addEventListener('click',()=>{clear();get('simStatus').textContent='Disconnected. The cloud simulation may still be running.'});
})();
