import test from 'node:test';
import assert from 'node:assert/strict';
import {timingSafeEqual} from 'node:crypto';
import worker, {Simulation} from './worker.mjs';
if (!crypto.subtle.timingSafeEqual) crypto.subtle.timingSafeEqual = (a,b) => timingSafeEqual(Buffer.from(a),Buffer.from(b));
class Storage {
  data=new Map(); alarmAt=null;
  async get(k){return structuredClone(this.data.get(k))} async put(k,v){this.data.set(k,structuredClone(v))}
  async getAlarm(){return this.alarmAt} async setAlarm(t){this.alarmAt=t} async deleteAlarm(){this.alarmAt=null}
  async transaction(fn){return fn(this)}
}
const token='a'.repeat(40);
const req=(path,method='GET',key=token)=>new Request('https://example.test'+path,{method,headers:key?{Authorization:'Bearer '+key}:{}});
function fixture(){const storage=new Storage();let obj=new Simulation({storage});return {storage,env:{SIMULATION_API_TOKEN:token,SIMULATION:{idFromName:x=>x,get:()=>obj}},restart:()=>obj=new Simulation({storage}),alarm:()=>obj.alarm()}}
test('authentication fails closed and routes are restricted',async()=>{const f=fixture();assert.equal((await worker.fetch(req('/status','GET',''),f.env)).status,401);assert.equal((await worker.fetch(req('/status','GET','b'.repeat(40)),f.env)).status,401);assert.equal((await worker.fetch(req('/status'),{...f.env,SIMULATION_API_TOKEN:undefined})).status,401);assert.equal((await worker.fetch(req('/orders','POST'),f.env)).status,404);assert.equal((await worker.fetch(req('/status'),f.env)).status,200)});
test('restart restores simulation and stop prevents updates',async()=>{const f=fixture();await worker.fetch(req('/start','POST'),f.env);assert.ok(await f.storage.getAlarm());for(let i=0;i<3;i++)await f.alarm();let before=await(await worker.fetch(req('/status'),f.env)).json();assert.equal(before.step,3);assert.equal(before.mode,'simulation');assert.ok(before.events.length);f.restart();assert.deepEqual(await(await worker.fetch(req('/status'),f.env)).json(),before);await f.alarm();await worker.fetch(req('/stop','POST'),f.env);assert.equal(await f.storage.getAlarm(),null);f.restart();await f.alarm();let after=await(await worker.fetch(req('/status'),f.env)).json();assert.equal(after.step,4);assert.equal(after.running,false)});
test('repeated start retains alarm',async()=>{const f=fixture();await worker.fetch(req('/start','POST'),f.env);const at=await f.storage.getAlarm();await worker.fetch(req('/start','POST'),f.env);assert.equal(await f.storage.getAlarm(),at)});

test('CORS only permits the dashboard and restricted methods and headers',async()=>{
 const f=fixture(), origin='https://momentum-radar-web.pages.dev';
 const preflight=new Request('https://example.test/start',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization'}});
 const ok=await worker.fetch(preflight,f.env); assert.equal(ok.status,204); assert.equal(ok.headers.get('Access-Control-Allow-Origin'),origin);
 const denied=await worker.fetch(new Request('https://example.test/status',{method:'OPTIONS',headers:{Origin:'https://evil.example','Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization'}}),f.env);assert.equal(denied.status,403);assert.equal(denied.headers.get('Access-Control-Allow-Origin'),null);
 const badHeader=await worker.fetch(new Request('https://example.test/status',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization, x-other'}}),f.env);assert.equal(badHeader.status,403);
 const unauthorized=await worker.fetch(new Request('https://example.test/status',{headers:{Origin:origin}}),f.env);assert.equal(unauthorized.status,401);assert.equal(unauthorized.headers.get('Access-Control-Allow-Origin'),origin);
 const result=await worker.fetch(new Request('https://example.test/status',{headers:{Origin:origin,Authorization:'Bearer '+token}}),f.env);assert.equal(result.status,200);assert.equal(result.headers.get('Access-Control-Allow-Origin'),origin);
 const other=await worker.fetch(new Request('https://example.test/status',{headers:{Origin:'https://evil.example',Authorization:'Bearer '+token}}),f.env);assert.equal(other.status,403);
});
