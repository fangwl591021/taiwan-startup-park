// Extract only bounded fields from the customer's own text, never attachments or quoted staff replies.
function customerSignals(messages){
 const result=new Map();
 let asked='';
 const question=/公司名稱|公司名|業種|產業別|營業項目|主要營業區域|營業區域|希望借址區域|借址區域|區域|如何得知|從哪裡得知|詢問來源|來源說明|借址目的|申辦時間|預算|其他需求|聯絡電話|手機/;
 const fields={'公司名稱':'company','公司名':'company','業種':'industry','產業別':'industry','營業項目':'industry','主要營業區域':'region','營業區域':'region','希望借址區域':'desired','借址區域':'desired','區域':'area','如何得知':'source','從哪裡得知':'source','詢問來源':'source','來源說明':'source_detail','借址目的':'purpose','申辦時間':'timing','預算':'budget','其他需求':'need'};
 for(const m of messages){
  if(/^[\w-]{1,180}$/.test(m.id)){
   const progress=value=>result.set('followup|'+value,{kind:'followup',value,id:m.id,time:m.time||''});
   if(m.role==='customer'){
    if(m.media&&['圖片','PDF','檔案'].includes(m.media.kind)&&!m.media.removed&&!m.media.pending)progress('客戶已傳附件');
    if(!m.media&&m.text?.trim()&&m.text!=='〔非文字訊息〕')progress('已有客戶來訊');
   }
   if(!m.media&&['customer','agent'].includes(m.role)&&m.text){
    const s=m.text.normalize('NFKC');
    // A completed action must be stated, not a question, promise, or requirement.
    if(!/[?？]|是否|如果|假如|尚未|還沒|未完成|沒有|未收到|不能|無法|請先|待確認|需要|預計|之後|將會/.test(s)){
     if(m.role==='customer'&&/(?:已經|已|剛剛)(?:提供|傳送|傳上|上傳|寄出|寄送)(?:相關|所需|申請|公司|登記|營登|簽約)?(?:文件|資料|合約|證明)/.test(s))progress('客戶已提供文件');
     if(m.role==='agent'&&/(?:已經|已)(?:提供|發送|傳送|寄出|寄送)(?:正式)?報價(?:單)?/.test(s))progress('已報價');
     if(/(?:已經|已|剛剛)(?:完成簽約|簽約完成|完成付款|完成匯款|簽署合約|收到款項|收到租金|確認收款|成交|匯款|付款)/.test(s)||/^(?:簽約|付款|匯款|成交)(?:已)?完成[。！!\s]*$/.test(s))progress('待核對成交');
    }
   }
  }
  if(m.role==='agent'&&!m.media&&/^[\w-]{1,180}$/.test(m.id)){
   const risk=(value)=>result.set('risk|'+value+'|'+m.id,{kind:'risk',value,id:m.id,time:m.time||''});
   if(!/勿|禁止|不可|請別|不會要求|不要(?!走公司|讓公司知道)|請小心|請注意詐騙|不可以|不應/.test(m.text)){
    if(/私下聯絡|加我(的)?(私人)?(line|賴)|私人帳號|加我好友/i.test(m.text))risk('客服疑似引導私聯');
    if(/轉到我|匯到我|私人帳戶|匯給我|個人帳戶/.test(m.text))risk('客服疑似私人收款');
    if(/不要走公司|不要讓公司知道|不用跟公司說|私下成交/.test(m.text))risk('客服疑似繞過公司');
   }
  }
  if(m.role!=='customer'){
   const qs=m.text?.match(new RegExp(question,'g'))||[];
   asked=qs.length===1?qs[0]:'';
   continue;
  }
  const previous=asked;asked='';
  if(m.role!=='customer'||m.media||!m.text||!/^[\w-]{1,180}$/.test(m.id))continue;
  const s=m.text.normalize('NFKC').trim();
  if(/身分證|身份證|驗證碼|密碼|銀行帳號|信用卡|匯款帳號|存摺|證件|護照|代收人|第三人|[A-Z][12]\d{8}/i.test(s))continue;
  const add=(kind,value)=>result.set(kind+'|'+value,{kind,value,id:m.id,time:m.time||''});
  if(!/不符合預算|不合理|不能接受/.test(s)&&/價格合理|價格可以接受|符合預算|價錢很優惠/.test(s))add('positive','價格符合預算');
  if(/地點方便|交通方便|位置很適合|地點很適合/.test(s))add('positive','據點便利');
  if(/服務很好|很專業|回覆很快|解說清楚/.test(s))add('positive','服務滿意');
  if(!/不會太貴|沒有超|不算太貴|不是太貴/.test(s)&&/太貴|超出預算|超過預算|預算不足/.test(s))add('negative','價格超出預算');
  if(/太遠|地點不合|不方便過去|沒有合適的據點/.test(s))add('negative','據點不符');
  if(/來不及|時程不合|時間無法配合/.test(s))add('negative','時程不符');
  if(/找到別家|選了別家|跟別家簽|已經找其他/.test(s))add('negative','選擇其他業者');
  if(/暫時不需要|不開公司了|暫緩設立/.test(s))add('negative','需求暫緩');
  if(/要投訴|我要檢舉|疑似詐騙|個資外洩/.test(s))add('risk','客戶申訴或個資疑慮');
  for(const part of s.split(/[\n;，,]/)){
   const match=part.trim().replace(/^\d+[.)、]\s*/,'').match(new RegExp('^('+question.source+')\\s*[:：]\\s*(.+)$'));
   const kind=fields[match?.[1]||previous];
   let value=(match?.[2]||part).trim().replaceAll('臺','台');
   if(!kind||!value||/^(好[的嗎]?|謝謝.*|收到|了解|沒有|無|不清楚|是|否|尚未|還沒|未定|ok)$/i.test(value)||value.length>50||/[@<>]|https?:|\d{6}|先生|小姐|女士|地址|[路街巷弄].*號|身分證|電話|姓名|統編|帳號/.test(value))continue;
   if(kind==='source'){
    if(/介紹|推薦|轉介/.test(value))value='轉介';
    else if(/廣告/.test(value))value='廣告';
    else if(/臉書|社群|facebook|instagram|^ig$|^fb$|line/i.test(value))value='社群';
    else if(/搜尋|google|yahoo|網路/i.test(value))value='自然搜尋';
    else value='其他';
   }
   if(kind==='need')continue;
   if(kind==='company'&&(value.length<2||!match&&!/^[\p{Script=Han}A-Za-z0-9&·]{2,40}(?:股份有限公司|有限公司|企業社|商行|工作室)$/u.test(value)))continue;
   if(!/^[\p{Script=Han}A-Za-z0-9&· /~$()-]+$/u.test(value))continue;
   add(kind,value);
  }
  const company=s.match(/(?:^|[\n,。;])\s*(?:(?:我們公司(?:名稱)?|公司名稱|公司名|公司|本公司|我是|我們是|抬頭)\s*(?:是|為|:)?\s*)?([\p{Script=Han}A-Za-z0-9&·]{2,40}?(?:股份有限公司|有限公司|企業社|商行|工作室))(?=$|[\s,。;!?])/u);
  if(company&&!/請問|貴公司|對方|客戶|是否|想成立|能否|想開|你們|可以/.test(company[1]))add('company',company[1]);
  const number=s.match(/(?:^|(?:我的|聯絡|公司)?(?:電話|手機|行動電話|聯絡方式|聯絡我|連絡電話)\s*(?:是|為|:)?\s*)((?:\+886[\s-]?|0)[2-9][\d -]{7,14}\d)(?=$|[\s,。;])/);
  if(number&&!/會計師|代理人|同事|房東|他的|她的|別人|對方|客戶|廠商|傳真/.test(s)){
   const phone=number[1].replace(/[\s-]/g,'').replace(/^\+886/,'0');
   if(/^(09\d{8}|0[2-8]\d{7,8})$/.test(phone))add('phone',phone);
  }
  for(const [value,re] of [
   ['借址登記',/借址|租地址|營登地址/],['公司設立',/設立公司|公司設立|成立公司|開公司/],
   ['工商登記',/工商登記|商業登記|營業登記/],['記帳報稅',/記帳|報稅/],['辦公空間',/辦公室|辦公空間|會議室/],
   ['遷址變更',/變更地址|地址變更|遷址|遷出|遷入/],['續約',/續約|續租/],['解約',/退租|解約|終止租約/],
   ['詢價',/價格|多少錢|費用|報價/],['預約參觀',/預約參觀|看場地/],['簽約',/簽約/],['信件轉寄',/轉寄|收信/]
  ])if(re.test(s)&&!/(?:不需要|不用|不想|不要|暫不|無需|不續約)/.test(s))add('need',value);
  for(const place of s.replaceAll('臺','台').match(/台北|新北|桃園|台中|新竹|台南|高雄|基隆|宜蘭|苗栗|彰化|南投|雲林|嘉義|屏東|花蓮|台東|澎湖|金門|連江/g)||[])add('area',place);
  if(/朋友介紹|轉介紹|轉介/.test(s))add('source','轉介');
  else if(/廣告/.test(s))add('source','廣告');
  else if(/社群|臉書|facebook|instagram/i.test(s))add('source','社群');
  else if(/google搜尋|網路搜尋|自然搜尋/i.test(s))add('source','自然搜尋');
  if(/不要(?:再)?聯絡|勿擾|請勿聯絡|不想收到|不要再打|拒絕推銷|停止推播|取消訂閱|退訂|不要再傳|不要再寄|不接受行銷/.test(s))add('followup','拒絕聯絡');
  else if(/再考慮|考慮一下|之後再|暫緩|晚點決定/.test(s))add('followup','暫緩決定');
  else if(/請回電|請聯絡我|麻煩回電/.test(s))add('followup','要求回電');
 }
 return [...result.values()];
}
