const $=s=>document.querySelector(s);
if(location.protocol!=='chrome-extension:'){
 $('#exit').href='/#chat';$('#exit').textContent='返回工作台';
}
const examples=[
 ['示範電商公司','想在台北借址登記，請問需要準備什麼文件？','您好，請問是新設公司還是遷址？','新設公司，預計下個月辦理。'],
 ['示範設計工作室','租約快到期了，請問怎麼續約？']
];
let data,index;
function show(i){
 index=i;
 $('#threads').replaceChildren();$('#messages').replaceChildren();
 $('textarea').value=data[i].draft;$('#status').textContent='';
 $('#subject').textContent=data[i].name;
 data.forEach((item,j)=>{
  const b=document.createElement('button');b.textContent=item.name;
  b.setAttribute('aria-pressed',String(j===i));
  const p=document.createElement('small');p.textContent=item.messages.at(-1).text;b.append(p);
  b.onclick=()=>show(j);$('#threads').append(b);
 });
 for(const m of data[i].messages){
  const a=document.createElement('article');a.className=m.out?'out':'in';
  const label=document.createElement('small');label.textContent=m.out?'我 · 模擬回覆':'示範客戶';
  a.append(label,document.createTextNode(m.text));$('#messages').append(a);
 }
 $('#messages').scrollTop=$('#messages').scrollHeight;
}
function reset(){
 data=examples.map(([name,...rows])=>({name,draft:'',messages:rows.map((text,i)=>({text,out:i===1}))}));
 show(0);
}
$('textarea').oninput=e=>data[index].draft=e.target.value;
$('form').onsubmit=e=>{
 e.preventDefault();const item=data[index],text=item.draft.trim();if(!text)return;
 item.messages.push({out:true,text});item.draft='';show(index);
 $('#status').textContent='模擬完成，未發送至 LINE。';
};
$('#reset').onclick=reset;
reset();