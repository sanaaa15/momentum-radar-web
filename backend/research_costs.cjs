// Estimated NSE equity-option order charges for the 21-24 December 2026 study.
// Upstox's posted schedule, not a broker contract note. All amounts are INR.
function estimatedOptionFee(turnover,side,mode='flat'){
 if(!Number.isFinite(turnover)||turnover<0||!['BUY','SELL'].includes(side))throw Error('Invalid fee input')
 if(mode==='flat')return 20
 if(mode!=='nse2026')throw Error('Unknown fee model')
 const brokerage=20,exchange=turnover*0.0003553,sebi=turnover*0.000001
 const gst=.18*(brokerage+exchange)
 const tax=side==='BUY'?turnover*.00003:turnover*.0015
 return Math.round((brokerage+exchange+sebi+gst+tax)*100)/100
}
module.exports={estimatedOptionFee}
