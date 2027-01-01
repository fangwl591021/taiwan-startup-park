// Taipei uses UTC+08:00 year-round. Count only the configured working days/minutes.
export type InboxHours={business_days:string;open_minute:number;close_minute:number;sla_minutes:number};
const dayMs=86400000,offset=8*3600000;
export function deadline(at:number,hours:InboxHours){
 const days=new Set(hours.business_days.split(',').filter(x=>/^[0-6]$/.test(x)).map(Number));
 if(!days.size||hours.close_minute<=hours.open_minute)throw Error('Invalid inbox hours');
 let cursor=at+offset,remaining=hours.sla_minutes*60000;
 while(remaining>0){
  const day=Math.floor(cursor/dayMs)*dayMs;
  const start=day+hours.open_minute*60000,end=day+hours.close_minute*60000;
  if(days.has(new Date(day).getUTCDay())&&cursor<end){
   cursor=Math.max(cursor,start);
   if(end-cursor>=remaining)return cursor+remaining-offset;
   remaining-=end-cursor;
  }
  cursor=day+dayMs;
 }
 return cursor-offset;
}
