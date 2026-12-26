# Real workerd + D1 (local, isolated): concurrency and atomicity
import json, urllib.request, concurrent.futures as cf, uuid
B='http://localhost:8799'
op=urllib.request.build_opener(urllib.request.ProxyHandler({}))
def api(m,u,b=None,t=None):
    r=urllib.request.Request(B+u,method=m,data=json.dumps(b).encode() if b is not None else None,headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+t} if t else {})})
    try:
        x=op.open(r); return x.status,json.loads(x.read())
    except urllib.error.HTTPError as e:
        raw=e.read()
        try: return e.code,json.loads(raw)
        except: return e.code,raw
ok=bad=0
def chk(n,c,d=''):
    global ok,bad
    ok+=bool(c); bad+=not c; print('PASS' if c else 'FAIL',n,'' if c else d)
T=api('POST','/api/auth/login',{'username':'Admin','password':'Admin2026'})[1]['token']
C=api('POST','/api/auth/login',{'username':'dilshan.wk@sureshanpaints.lk','password':'Cashier@2026'})[1]['token']
WK='br_waikkala';MG='br_maradagahamula'
def prod(q=20000,**k):
    s,d=api('POST','/api/products',{'sku':'D1-'+uuid.uuid4().hex[:8],'name':'D1 paint','base_unit_id':'u_l','allow_fractional':True,'allow_custom_qty':True,'default_cost_cents':100000,'default_retail_cents':160000,'default_wholesale_cents':140000,'opening_branch_id':WK,'opening_qty_milli':q,**k},T); assert s==201,d; return d['id']
def onhand(p,b=WK): return next(x['on_hand_milli'] for x in api('GET','/api/products?branch_id='+b,None,T)[1]['products'] if x['id']==p)
def sale(p,q,t=T,**k): return api('POST','/api/pos/invoices',{'branch_id':WK,'customer_id':'cust_walkin','items':[{'product_id':p,'qty_milli':q}],'payments':[{'method':'CASH','amount_cents':99999999}],**k},t)
ex=cf.ThreadPoolExecutor(12)
p=prod(1000); r=list(ex.map(lambda t:sale(p,1000,t),[T,C])); chk('H last tin sold once',sorted(x[0] for x in r)==[201,409],r); chk('H stock 0',onhand(p)==0)
p=prod(10000); r=list(ex.map(lambda i:sale(p,1000),range(12))); s=[x[0] for x in r]; chk('H 12 tills, 10 tins',s.count(201)==10 and s.count(409)==2,s); n=[x[1]['invoice']['invoice_number'] for x in r if x[0]==201]; chk('H unique numbers',len(set(n))==10); chk('H stock exactly 0',onhand(p)==0)
p=prod(); k=uuid.uuid4().hex; r=list(ex.map(lambda i:sale(p,1000,idempotency_key=k),range(8))); chk('I same key x8 -> one invoice',len({x[1]['invoice']['id'] for x in r})==1 and onhand(p)==19000,[x[0] for x in r])
p=prod(); [sale(p,q) for q in(250,500,750)]; chk('B 18.5 L left',onhand(p)==18500)
s,d=api('POST','/api/pos/invoices',{'branch_id':WK,'customer_id':'cust_walkin','items':[{'product_id':p,'qty_milli':1000},{'product_id':'prod_dulux_ws_4l','qty_milli':900000}],'payments':[{'method':'CASH','amount_cents':99999999999}]},T); chk('H short line rolls back',s==409 and onhand(p)==18500,(s,d))
s,d=sale(p,2000); inv,it=d['invoice'],d['items'][0]
r=list(ex.map(lambda i:api('POST','/api/pos/returns',{'invoice_id':inv['id'],'refund_method':'CASH','reason':'test','items':[{'invoice_item_id':it['id'],'return_base_qty_milli':2000}]},T),range(5))); chk('E 5 simultaneous returns -> 1',[x[0] for x in r].count(201)==1 and onhand(p)==18500,[x for x in r])
s,d=api('POST','/api/transfers',{'source_branch_id':WK,'destination_branch_id':MG,'items':[{'product_id':p,'requested_qty_milli':3500}]},T); tid=d['transfer']['id']; api('POST',f'/api/transfers/{tid}/approve',{},T)
r=list(ex.map(lambda i:api('POST',f'/api/transfers/{tid}/dispatch',{},T),range(4))); chk('D one dispatch',[x[0] for x in r].count(200)==1 and onhand(p)==15000,r)
i=next(t for t in api('GET','/api/transfers',None,T)[1]['transfers'] if t['id']==tid)['items'][0]['id']
r=list(ex.map(lambda _:api('POST',f'/api/transfers/{tid}/receive',{'items':[{'transfer_item_id':i,'received_qty_milli':3500}]},T),range(4))); chk('D one receive',[x[0] for x in r].count(200)==1 and onhand(p,MG)==3500,r)
c=api('POST','/api/customers',{'name':'Credit C','phone':'07'+str(uuid.uuid4().int)[:8],'credit_limit_cents':200000},T)[1]['customer']['id']
r=list(ex.map(lambda _:sale(p,1000,customer_id=c,payments=[{'method':'CREDIT','amount_cents':0}]),range(4))); chk('C credit limit holds under load',[x[0] for x in r].count(201)==1,r)
r=list(ex.map(lambda _:api('POST',f'/api/customers/{c}/payments',{'branch_id':WK,'payment_method':'CASH','amount_cents':160000},T),range(4))); chk('C settled once',[x[0] for x in r].count(201)==1,r)
s,d=api('POST','/api/products/imports',{'branch_id':WK,'rows':[{'sku':f'BULK-{i}','name':f'Bulk item {i}','unit':'pcs','retail':'10','opening_stock':'2'} for i in range(1000)]},T); chk('F 1000 rows on D1',s==201 and d['summary']['create']==1000,(s,str(d)[:200]))
s,d=api('POST',f"/api/products/imports/{d['id']}/rollback",{},T); chk('F undo 1000',d.get('removed')==1000,d)
s,d=api('POST','/api/auth/login',{'username':'x'*3_000_000,'password':'abcd'}); chk('G oversized request refused',s==413,s)
L=lambda pw:api('POST','/api/auth/login',{'username':'accounts@sureshanpaints.lk','password':pw})[0]
for _ in range(5): L('wrong')
chk('G lock after 5 wrong passwords',L('Account@2026')==429)
for u in ['/api/dashboard/executive?range=quarter','/api/reports/sales?range=quarter','/api/accounting/summary','/api/suppliers','/api/settings/backup','/api/team/users','/api/team/audit-logs','/api/loyalty','/api/branches','/api/products/batches','/api/products/movements','/api/products/export/csv','/api/auth/shifts?branch_id='+WK]:
    s=0
    r=urllib.request.Request(B+u,headers={'Authorization':'Bearer '+T}); s=op.open(r).status; chk('200 '+u,s==200,s)
print(ok,'passed',bad,'failed')
