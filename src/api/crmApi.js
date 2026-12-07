const enc = encodeURIComponent;
export function crmApiModule(request) {
  const base = '/api/crm';
  const write = (method,path,data) => request(base+path,{method,body:JSON.stringify(data)});
  const account = id => '/accounts/'+enc(id);
  const campaign = id => '/campaigns/'+enc(id);
  return {crm:{
    campaigns:() => request(base+'/campaigns'), campaign:id => request(base+campaign(id)),
    createCampaign:data => write('POST','/campaigns',data), editCampaign:(id,data) => write('PATCH',campaign(id),data),
    previewCampaign:data => write('POST','/campaigns/preview',data),
    campaignAction:(id,action,data) => write('POST',campaign(id)+'/'+action,data),
    reconcileCampaignItem:(id,itemId,data) => write('POST',campaign(id)+'/items/'+enc(itemId)+'/reconcile',data),
    accounts(filters = {}) {
      const query = new URLSearchParams(Object.entries(filters).filter(([,v]) => v !== '' && v != null));
      return request(base+'/accounts'+(query.size ? '?'+query : ''));
    },
    account:id => request(base+account(id)), radar:() => request(base+'/radar'),
    summary:() => request(base+'/summary'), goals:() => request(base+'/goals?months=13'),
    create:data => write('POST','/accounts',data), patch:(id,data) => write('PATCH',account(id),data),
    action:(id,data) => write('PUT',account(id)+'/next-action',data),
    done:(id,data) => write('POST',account(id)+'/next-action/done',data),
    note:(id,data) => write('POST',account(id)+'/notes',data),
    link:(id,data) => write('PUT',account(id)+'/biz-client',data),
    addContact:(id,data) => write('POST',account(id)+'/contacts',data),
    editContact:(id,data) => write('PATCH','/contacts/'+enc(id),data),
    deleteContact:(id,data) => write('DELETE','/contacts/'+enc(id),data),
  }};
}
