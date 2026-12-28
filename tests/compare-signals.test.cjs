const {test}=require('node:test')
const assert=require('node:assert/strict')
const {compare}=require('../backend/compare_signal_candidates.cjs')

test('candidate study ignores candles ending after its cutoff',()=>{
 const day='2026-12-28',start=Date.parse(day+'T09:15:00+05:30')
 const prior=[]
 for(let date=15;date<=25;date++){
  for(let minute=15;minute<35;minute++){
   prior.push([`2026-12-${date}T09:${minute}:00+05:30`,100,101,99,100,100])
  }
 }
 const current=[
  ['2026-12-28T09:15:00+05:30',100,102,100,102,200],
  ['2026-12-28T09:16:00+05:30',102,104,102,104,250],
  ['2026-12-28T09:17:00+05:30',104,110,104,110,300],
 ]
 const item={symbol:'TEST',key:'future',tick:.05,expiry:'2026-12-31',prior,current}
 const input={day,session:{start,end:start+5*60000},cutoff:start+2*60000,items:[item]}
 const expected=compare(input)
 const withFuture=compare({...input,items:[{...item,current:[...current,['2026-12-28T09:18:00+05:30',110,999,1,2,100000]]}]})
 assert.deepEqual(expected,withFuture)
 assert.equal(expected.unavailable,0)
 assert.equal(compare({...input,items:[{key:'missing'}]}).unavailable,1)
})
