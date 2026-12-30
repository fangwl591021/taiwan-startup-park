export const channels=['廣告','社群','轉介','自然搜尋','其他'];
export function inquiry(){
 return `<div class="form-grid">
 <label>業種<input required name="industry" maxlength="60" placeholder="例如，電商、室內設計" list="industries"></label>
 <datalist id="industries"><option>電子商務</option><option>設計</option><option>顧問服務</option><option>資訊服務</option><option>批發零售</option><option>餐飲</option></datalist>
 <label>借址目的<input required name="purpose" maxlength="150" placeholder="例如，新設公司或遷址"></label>
 <label>主要營業區域<input required name="region" maxlength="60" placeholder="例如，台中市"></label>
 <label>希望借址區域<input required name="desired" maxlength="60" placeholder="例如，西屯區或不限"></label>
 <label>詢問來源<select required name="channel"><option value="">請選擇</option>${channels.map(c=>'<option>'+c+'</option>').join('')}</select></label>
 <label>來源說明（選填）<input name="source_detail" maxlength="100" placeholder="平台、活動或轉介代碼"></label>
 <label>預計申辦時間<select required name="timing"><option value="">請選擇</option><option>一週內</option><option>一個月內</option><option>三個月內</option><option>尚未決定</option></select></label>
 <label>預算（選填）<input name="budget" maxlength="60" placeholder="例如，每月 2,000 元"></label>
 </div><label>其他需求（選填）<textarea name="detail" maxlength="600" placeholder="可補充預計經營內容或希望了解的服務，請勿填寫個資與帳號。"></textarea></label>`;
}
