const {test}=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
function setup(){
 const nodes={};class Element{constructor(){this.handlers={};this.value='';this.textContent='';this.children=[];this.disabled=false}addEventListener(name,fn){this.handlers[name]=fn}replaceChildren(...children){this.children=children}append(...children){this.children.push(...children)}}
 for(const id of ['simConnect','simToken','simRows','simEvents','simStart','simStop','simDisconnect','simStatus'])nodes[id]=new Element();
 let running=false;const calls=[];const fetch=async(url,options)=>{calls.push({url,options});if(url.endsWith('/start'))running=true;if(url.endsWith('/stop'))running=false;return {ok:true,status:200,json:async()=>({mode:'simulation',running,step:2,rows:[{symbol:'DEMO-A',price:100,change:1,rvol:3}],events:[]})}};
 const context={document:{getElementById:id=>nodes[id],createElement:()=>new Element()},fetch,AbortSignal,setTimeout:()=>1,clearTimeout:()=>{},Date};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../momentum-web/cloud-simulation.js'),'utf8'),context);
 return {nodes,calls};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('simulation dashboard connects, renders, starts, stops and forgets token',async()=>{
 const {nodes,calls}=setup();const token='A'.repeat(43);nodes.simToken.value=token;nodes.simConnect.handlers.submit({preventDefault(){}});await tick();
 assert.equal(nodes.simToken.value,'');assert.match(nodes.simStatus.textContent,/Stopped/);assert.equal(nodes.simRows.children[0].children[0].textContent,'DEMO-A');assert.equal(calls[0].options.headers.Authorization,'Bearer '+token);assert.equal(nodes.simStart.disabled,false);
 nodes.simStart.handlers.click();await tick();assert.match(nodes.simStatus.textContent,/Running/);assert.equal(calls.at(-1).options.method,'POST');
 nodes.simStop.handlers.click();await tick();assert.match(nodes.simStatus.textContent,/Stopped/);nodes.simDisconnect.handlers.click();assert.equal(nodes.simStart.disabled,true);assert.equal(nodes.simRows.children.length,0);
});
test('invalid token is rejected without a request',async()=>{const {nodes,calls}=setup();nodes.simToken.value='bad';nodes.simConnect.handlers.submit({preventDefault(){}});await tick();assert.equal(calls.length,0);assert.match(nodes.simStatus.textContent,/valid simulation token/) });
