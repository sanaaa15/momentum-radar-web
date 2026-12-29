const dayInput=document.getElementById('day')
const statusText=document.getElementById('status')
const button=document.getElementById('download')
dayInput.value=RadarMarket.dayOf(Date.now())
dayInput.max=dayInput.value
button.onclick=async()=>{
  button.disabled=true
  try{
    const day=dayInput.value
    const records=await RadarStorage.journalDay(day)
    if(!records.length){statusText.textContent='No recorded decisions for this date.';return}
    const blob=new Blob(records.map(record=>JSON.stringify(record.row)+'\n'),{type:'application/x-ndjson'})
    const url=URL.createObjectURL(blob)
    const link=document.createElement('a')
    link.href=url
    link.download='Momentum-Radar-'+day+'.jsonl'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
    statusText.textContent=records.length+' records exported.'
  }catch{statusText.textContent='Could not read the private journal.'}
  finally{button.disabled=false}
}
