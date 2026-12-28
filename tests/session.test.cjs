const {test}=require('node:test')
const assert=require('node:assert/strict')
const {Rules,simulate}=require('../backend/session.cjs')
test('opening RVOL uses comparable prior sessions only',()=>{
 const history=[]
 for(let i=10;i<=16;i++)history.push(['2026-12-'+i+'T09:15:00+05:30',10,11,9,10,i===16?10000:10])
 const r=new Rules({timeframe_minutes:1,ema_fast:2,ema_slow:4,vwap_required:true,breakout_required:true,rvol_threshold:1.5},history,'2026-12-16')
 const d={bar:Date.parse(history.at(-1)[0]),open:10,high:13,low:10,close:13,volume:20,vwap:11}
 r.observe(d)
 assert.equal(d.ratio,2)
 assert.equal(d.qualified,'CE')
})
test('ambiguous next bar exits at stop, with no future event in opening frame',()=>{
 const input={session:{start:0,end:120000},signals:[{option:'o',symbol:'A',side:'CE',strike:10,decision:60000,tick:1,lot:1}],bars:new Map([['o',new Map([[0,{h:12,l:10,v:100}],[60000,{o:12,l:7,h:22,c:20,v:10}]])]]),config:{risk_percent:1},capital:10000,maxLots:1,fee:1,slippage:1}
 const result=simulate(input)
 assert.deepEqual(result,simulate(input))
 assert.equal(result.events[0].trades[0].status,'Open')
 assert.equal(result.events[1].trades[0].reason,'Stop')
 assert.equal(result.events[1].cash,9994)
})
test('research target changes only the exit objective while costs remain applied',()=>{
 const base={session:{start:0,end:180000},signals:[{option:'o',symbol:'A',side:'CE',strike:10,decision:60000,tick:1,lot:1}],
 bars:new Map([['o',new Map([[0,{h:12,l:10,v:100}],[60000,{o:12,l:11,h:14,c:13,v:100}],[120000,{o:13,l:12,h:18,c:17,v:100}]])]]),
 config:{risk_percent:10},capital:10000,maxLots:1,fee:1,slippage:1}
 const standard=simulate(base).events.at(-1).trades[0]
 const faster=simulate({...base,config:{...base.config,research_target_ticks:1}}).events.at(-1).trades[0]
 assert.equal(standard.target,19)
 assert.equal(faster.target,14)
 assert.equal(faster.net,-2)
 assert.equal(faster.fees,2)
})
