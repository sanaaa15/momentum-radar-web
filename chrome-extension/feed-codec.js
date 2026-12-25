/* Upstox Market Data Feed V3 protobuf subset (official SDK field numbers).
   Decode only the market status, trade, depth and OHLC fields used by Radar. */
(() => {
  const types = ['initial_feed','live_feed','market_info']
  const statuses = ['PRE_OPEN_START','PRE_OPEN_END','NORMAL_OPEN','NORMAL_CLOSE','CLOSING_START','CLOSING_END']
  const schemas = {
    LTPC:{1:['ltp','double'],2:['ltt','int'],3:['ltq','int'],4:['cp','double']},
    Quote:{1:['bidQ','int'],2:['bidP','double'],3:['askQ','int'],4:['askP','double']},
    OHLC:{1:['interval','text'],2:['open','double'],3:['high','double'],4:['low','double'],
      5:['close','double'],6:['vol','int'],7:['ts','int']},
    MarketLevel:{1:['bidAskQuote','Quote','repeat']},
    MarketOHLC:{1:['ohlc','OHLC','repeat']},
    MarketFullFeed:{1:['ltpc','LTPC'],2:['marketLevel','MarketLevel'],4:['marketOHLC','MarketOHLC'],
      6:['vtt','int'],9:['tbq','double'],10:['tsq','double']},
    FullFeed:{1:['marketFF','MarketFullFeed']},
    Feed:{2:['fullFeed','FullFeed']},
    FeedsEntry:{1:['key','text'],2:['value','Feed']},
    SegmentStatusEntry:{1:['key','text'],2:['value','int']},
    MarketInfo:{1:['segmentStatus','SegmentStatusEntry','map']},
    FeedResponse:{1:['type','int'],2:['feeds','FeedsEntry','map'],3:['currentTs','int'],4:['marketInfo','MarketInfo']}
  }
  const textDecoder=new TextDecoder()

  function decodeFeed(buffer){
    const bytes=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer)
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    let at=0
    function varint(end){
      let value=0,weight=1
      for(let i=0;i<10;i++){
        if(at>=end)throw Error('Truncated protobuf')
        const b=bytes[at++]
        value+=(b&127)*weight
        if(!(b&128))return value
        weight*=128
      }
      throw Error('Invalid protobuf integer')
    }
    function length(end){
      const size=varint(end)
      if(!Number.isSafeInteger(size)||size<0||at+size>end)throw Error('Invalid protobuf length')
      return size
    }
    function skip(wire,end){
      if(wire===0){varint(end);return}
      if(wire===2){
        const size=length(end);at+=size
      }else if(wire===1)at+=8
      else if(wire===5)at+=4
      else throw Error('Unsupported protobuf wire type')
      if(at>end)throw Error('Truncated protobuf')
    }
    function decode(name,end){
      const result=Object.create(null),schema=schemas[name]
      while(at<end){
        const tag=varint(end),field=schema[tag>>>3],wire=tag&7
        if(!field){skip(wire,end);continue}
        const [key,type,mode]=field
        let value
        if(type==='int'&&wire===0){
          value=varint(end)
          if(!Number.isSafeInteger(value))throw Error('Invalid protobuf integer')
        }else if(type==='double'&&wire===1){
          if(at+8>end)throw Error('Truncated protobuf double')
          value=view.getFloat64(at,true);at+=8
        }else if(wire===2&&type!=='int'&&type!=='double'){
          const size=length(end),stop=at+size
          if(type==='text'){value=textDecoder.decode(bytes.subarray(at,stop));at=stop}
          else value=decode(type,stop)
        }else{
          skip(wire,end);continue
        }
        if(mode==='repeat')(result[key]??=[]).push(value)
        else if(mode==='map'){
          if(typeof value.key==='string')(result[key]??=Object.create(null))[value.key]=
            type==='SegmentStatusEntry'?statuses[value.value??0]:value.value
        }else result[key]=value
      }
      return result
    }
    const result=decode('FeedResponse',bytes.length)
    result.type=types[result.type??0]
    return result
  }
  globalThis.RadarFeedCodec={decodeFeed}
  if(typeof module!=='undefined')module.exports=globalThis.RadarFeedCodec
})()
