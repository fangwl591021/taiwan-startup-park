// Only constants reach the event taxonomy. Never use a caller's path or action verbatim.
export const catalog={
 ACCESS:['login_success','login_failure','logout','session_revoked','permission_denied'],
 READ:['customer_search','list_view','detail_view','line_thread_read','contract_view','attachment_preview','pii_reveal','billing_view','report_view'],
 WRITE:['create','update','archive','restore','assignment_requested','assignment_approved','assignment_rejected','assignment_cancelled','merge_requested','merge_completed'],
 EXPORT:['export_request','export_approved','export_denied','export_generated','download','export_expired','export_revoked','export_failed'],
 SECURITY:['staff_grant_changed','role_changed','credential_reset','risk_reviewed','audit_access','audit_export'],
 SYSTEM:['migration','backfill','notification_job','worker_delivery','inbox_processing','webhook_received','integrity_check','review_scan','survey_submission']
};
export type Category=keyof typeof catalog;
export function category(action:string){
 const key=(Object.keys(catalog) as Category[]).find(k=>catalog[k].includes(action));
 if(!key)throw Error('unknown audit action');
 return key;
}
export function safeId(id:unknown){
 return typeof id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(id)&&!(/^[UCR][0-9a-f]{32}$/i.test(id)||/\d{8,}/.test(id)&&!/^([\da-f-]{36}|[\da-f]{64})$/i.test(id))?id:null;
}
const families='crm staff conversations businesses tenants opportunities operations review visitors dashboard admin activity dialogues platform workspace templates platform-workspaces platform-runtime changes line integrations website-knowledge audit me'.split(' ');
export const panels:Record<string,string>={
 me:'detail_view',logout:'logout',lookup:'detail_view',search:'customer_search',groupList:'list_view',leadList:'list_view',activityStamp:'detail_view',
 lineThread:'line_thread_read',linePreview:'attachment_preview',lineContent:'download',documents:'attachment_preview',vision:'attachment_preview',
 rememberGroup:'update',crmList:'list_view',insights:'report_view',overview:'report_view',library:'list_view',campaigns:'list_view',audience:'list_view',
 campaignReview:'detail_view',campaignSave:'create',campaignApprove:'update',campaignSend:'update',crmSyncStatus:'update',checkpoint:'update',
 learn:'update',history:'update',case:'create',hint:'detail_view',dailyWork:'detail_view',crmFollowup:'update',crmClassify:'update',officialProfile:'update',signals:'update',autoCreate:'create',
 create:'create',link:'update',unlink:'update'
};
export function describe(url:URL,method:string){
 const [root,k,id,sub,more]=url.pathname.slice(5).split('/');
 let type=families.includes(root)?root:'api', resource:string|null=null;
 let action=method==='GET'?'list_view':method==='POST'?'create':'update';
 if(['staff-panel','staff-panel-session'].includes(root))type='panel';
 if(root==='auth'||root==='demo'&&k==='login'){type='session';action='login_success';}
 if(root==='logout'){type='session';action='logout';}
 if(root==='audit'){type='audit';action=k==='export'?'audit_export':'audit_access';resource=safeId(id);}
 if(root==='crm'&&k==='management'){
  type='management';if(method==='GET')action='report_view';resource=safeId(sub);
 }
 if(root==='crm'&&k==='security'){
  type='security';resource=safeId(sub||id);if(id==='exports')action=more==='download'?'download':'export_request';if(id==='alerts'&&method==='POST')action='risk_reviewed';
 }
 if(root==='crm'&&k==='renewals'){
  type='renewal';resource=safeId(id);if(method==='GET'&&sub==='document')action='download';
 }
 if(root==='crm'&&k==='inbox'){
  type='inbox';resource=id==='threads'?safeId(sub):null;
  if(method==='GET'&&more==='messages')action='line_thread_read';
  if(method==='GET'&&more==='attachment')action='download';
  if(method==='POST')action=more==='handover'?'assignment_requested':more==='assign'?'assignment_approved':'update';
 }
 if(root==='crm'){
  const v2=k==='v2',kind=v2?id:k,key=v2?sub:id,verb=v2?more:sub;
  if(kind==='people'||kind==='customers'||kind==='assistant'){
   type='customer';resource=kind==='assistant'||key==='unassigned'?null:safeId(key);
   if(kind==='assistant')action=key==='search'?'customer_search':'detail_view';
   if(verb==='reveal')action='pii_reveal';
  }else if(['staff','cases','tenants','teams','assignment-requests','intake','roles'].includes(kind)){
   type=kind;resource=safeId(key);
   if(kind==='staff'&&method==='PATCH')action='staff_grant_changed';
   if(kind==='assignment-requests'&&method==='POST')action='assignment_requested';
  }
 }else if(['opportunities','tenants','businesses','conversations','staff','review','visitors','templates','platform-workspaces'].includes(root)){
  resource=safeId(k);
  if(['config','analysis','links','scan','spend'].includes(k))resource=null;
  if(root==='staff'&&method!=='GET')action=id==='password'?'credential_reset':'role_changed';
  if(root==='businesses'){
   if(['subscriptions','mail','mail-preview','tickets','invoices','contracts','services'].includes(id)){
    type=id;resource=safeId(sub)??resource;
   }
   if(method==='GET'&&['operations','service-summary','contracts'].includes(id))action='contract_view';
   if(method==='GET'&&id==='invoices')action='billing_view';
  }
  if(root==='review'&&resource&&method==='PATCH')action='risk_reviewed';
  if(root==='conversations'&&id==='messages'&&method==='GET')action='line_thread_read';
 }
 if(root==='admin'&&['risk','monitor'].includes(k)){
  type=k;resource=safeId(sub);
  if(id==='events'&&method==='PATCH')action='risk_reviewed';
  if(['chats','groups','inbox'].includes(id)&&method==='GET')action='line_thread_read';
 }
 if(root==='line'&&k==='inbox')action=method==='GET'?'line_thread_read':'update';
 if(root==='line'&&k==='settings')resource=safeId(id);
 if(root==='operations'&&k==='plans')resource=safeId(id);
 if(root==='platform-runtime')resource=safeId(k);
 if(root==='activity'||root==='platform'&&k==='activity')action='audit_access';
 if(root==='activity')resource=safeId(url.searchParams.get('business_id'));
 if(root==='admin'&&id==='opportunities'&&method==='PATCH')action='risk_reviewed';
 if(root==='me')action='detail_view';
 if(root==='opportunities'&&id&&method!=='GET'||root==='conversations'&&more==='retry')action='update';
 if(root==='crm'&&k==='v2'&&more==='assign')action='assignment_approved';
 if(root==='dashboard'||root==='visitors'&&k==='analysis')action='report_view';
 if(action==='list_view'&&resource)action='detail_view';
 if(action==='list_view'&&(url.searchParams.has('q')||url.searchParams.has('tag')))action='customer_search';
 if(root!=='audit'&&/\/exports?(?:\/|$)/.test(url.pathname))action='export_request';
 return {type,resource,action};
}
export const operations:Record<string,string>={
 security_export_requested:'export_request',security_export_approved:'export_approved',security_export_denied:'export_denied',security_export_generated:'export_generated',security_export_downloaded:'download',security_export_revoked:'export_revoked',security_alert_reviewed:'risk_reviewed',
 inbox_backfill:'backfill',inbox_assign:'assignment_approved',inbox_handover:'assignment_requested',inbox_reply:'create',inbox_notes:'create',
 employee_sign_in:'login_success',employee_password_set:'credential_reset',staff_status:'staff_grant_changed',staff_created:'role_changed',
 crm_job_changed:'staff_grant_changed',crm_transfer_requested:'assignment_requested',crm_transfer_approved:'assignment_approved',
 crm_transfer_rejected:'assignment_rejected',crm_transfer_cancelled:'assignment_cancelled',crm_pool_assigned:'assignment_approved',
 crm_assignment_changed:'assignment_approved',assignment_changed:'assignment_approved',service_assignment_changed:'assignment_approved',
 crm_contact_reveal:'pii_reveal',crm_emergency_reveal:'pii_reveal',crm_profile_updated:'update',crm_person_updated:'update',
 platform_business_member_changed:'staff_grant_changed',contract_status_changed:'update',opportunity_won:'update',
 ledger_recorded:'create',payment_recorded:'update',message_retried:'update',line_message_retry_requested:'update'
};
