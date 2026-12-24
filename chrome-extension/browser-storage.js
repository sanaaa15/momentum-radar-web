/* Browser-profile storage. Tokens never enter the journal or local Chrome storage. */
(() => {
  let database
  function openDatabase(){
    if(database)return database
    database=new Promise((resolve,reject)=>{
      const request=indexedDB.open('momentum-radar-private',1)
      request.onupgradeneeded=()=>{
        const db=request.result
        db.createObjectStore('private')
        const journal=db.createObjectStore('journal',{keyPath:'id',autoIncrement:true})
        journal.createIndex('day','day')
      }
      request.onsuccess=()=>resolve(request.result)
      request.onerror=()=>reject(Error('Profile storage unavailable'))
    })
    return database
  }
  async function transaction(store,mode,operation){
    const db=await openDatabase()
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,mode)
      let result
      try{result=operation(tx.objectStore(store))}catch(error){reject(error);return}
      tx.oncomplete=()=>resolve(result?.result)
      tx.onabort=tx.onerror=()=>reject(Error('Profile storage unavailable'))
    })
  }
  const get=key=>transaction('private','readonly',store=>store.get(key))
  const put=(key,value)=>transaction('private','readwrite',store=>store.put(value,key))
  const remove=key=>transaction('private','readwrite',store=>store.delete(key))
  const label=new TextEncoder().encode('Momentum Radar Analytics Token v1')

  async function encryptToken(token){
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:label},key,new TextEncoder().encode(token))
    return {key,iv,ciphertext}
  }
  async function decryptToken(record){
    const {key,iv,ciphertext}=record
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:label},key,ciphertext)
    return new TextDecoder().decode(plain)
  }
  async function rememberToken(token){
    await put('analytics-token',await encryptToken(token))
  }
  async function readToken(){
    const record=await get('analytics-token')
    return record?await decryptToken(record):null
  }
  function forgetToken(){return remove('analytics-token')}
  function journalRows(rows){
    if(!rows.length)return Promise.resolve()
    return transaction('journal','readwrite',store=>{
      for(const row of rows)store.add(row)
    })
  }
  async function journalDay(day){
    const db=await openDatabase()
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('journal','readonly')
      const request=tx.objectStore('journal').index('day').getAll(day)
      request.onsuccess=()=>resolve(request.result)
      request.onerror=()=>reject(Error('Journal unavailable'))
    })
  }
  globalThis.RadarStorage={get,put,remove,rememberToken,readToken,forgetToken,encryptToken,decryptToken,journalRows,journalDay}
  if(typeof module!=='undefined')module.exports=globalThis.RadarStorage
})()
