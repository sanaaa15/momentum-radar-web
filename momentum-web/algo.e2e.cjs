const {chromium}=require('@playwright/test')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'chrome'})
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}})
  await page.route('http://localhost/**',route=>{
   const path=new URL(route.request().url()).pathname
   return route.fulfill({path:'out'+(path==='/'?'/index.html':path)})
  })
  await page.route('**/api/v1/**',route=>{
   const path=new URL(route.request().url()).pathname
   const body=path.endsWith('/broker/status')?{connected:true}:
    path.endsWith('/alerts')?[]:
    path.endsWith('/strategy/configs')?[{version:3,status:'active',parameters:{
     timeframe_minutes:1,ema_fast:5,ema_slow:13,rvol_threshold:'1.8',risk_percent:'1.0',exit_style:'fixed'}}]:
    {trades:[],cash:100000}
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)})
  })
  await page.goto('http://localhost/')
  await page.getByRole('button',{name:'Algo',exact:true}).click()
  await page.getByText('Active strategy version 3.',{exact:false}).waitFor()
  assert.equal(await page.locator('input[type=number]').nth(0).inputValue(),'5')
  assert.equal(await page.locator('input[type=number]').nth(1).inputValue(),'13')
  assert.equal(await page.locator('input[type=range]').inputValue(),'1.8')
  assert(await page.getByText(/2% stop with 5% or 10% target was tested and is not active/).isVisible())
  await page.getByRole('button',{name:'Trailing Stop',exact:true}).click()
  assert(await page.getByRole('button',{name:'Activate Strategy'}).isDisabled())
  console.log('Algo screen loads active configuration and keeps unsupported live exits disabled.')
 }finally{await browser.close()}
})().catch(error=>{console.error(error.message);process.exitCode=1})
