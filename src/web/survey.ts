import {inquiry} from './intake.js';
const token=location.hash.slice(1),panel=document.querySelector<HTMLElement>('#intake')!;
history.replaceState(null,'',location.pathname);
document.querySelector('#leave')!.addEventListener('click',()=>{
 panel.textContent='問卷已關閉，您可以關閉此分頁。';window.close();
});
if(!/^[a-f0-9-]{72}$/.test(token))panel.textContent='請使用承辦人提供的完整連結開啟問卷。';
else{
 panel.innerHTML='<p>約需 1 分鐘。您的回答會連結到這次詢問的案件，供承辦人跟進及分析借址需求，可能由阿里雲 AI 協助整理。</p><form>'+inquiry()+'<p role="alert" class="form-error"></p><button class="primary" type="submit">送出問卷</button></form>';
 panel.querySelector('form')!.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget as HTMLFormElement,button=form.querySelector('button')!;
  if(button.disabled)return;button.disabled=true;
  try{
   const response=await fetch('/api/survey/respond',{method:'POST',credentials:'omit',headers:{'X-Requested-With':'tsp','Content-Type':'application/json'},
    body:JSON.stringify({...Object.fromEntries(new FormData(form)),token})});
   const data=await response.json();
   if(response.ok&&data.ok)panel.innerHTML='<h2>已收到您的問卷</h2><p>謝謝您提供資訊，承辦人會依照需求跟進。</p>';
   else if(response.status===410)panel.textContent=data.error;
   else throw Error(data.error||'問卷暫時無法送出');
  }catch{form.querySelector('.form-error')!.textContent='無法送出，請確認必填欄位與網路，或聯絡承辦人。';button.disabled=false;}
 });
}
