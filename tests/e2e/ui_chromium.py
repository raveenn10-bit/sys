import json,re,sys,uuid
from playwright.sync_api import sync_playwright
B='http://localhost:8799'; ok=bad=0; errs=[]
def chk(n,c,d=''):
    global ok,bad
    ok+=bool(c); bad+=not c; print('PASS' if c else 'FAIL',n,'' if c else d,flush=True)
SKU='E2E'+uuid.uuid4().hex[:5].upper()
with sync_playwright() as pw:
    br=pw.chromium.launch()
    cx=br.new_context(viewport={'width':1366,'height':860}); pg=cx.new_page(); pg.set_default_timeout(9000)
    pg.on('console',lambda m:errs.append(m.text) if m.type=='error' else None); pg.on('pageerror',lambda e:errs.append('PAGEERROR '+str(e)))
    pg.on('dialog',lambda d:d.accept())
    def go(p): pg.goto(B+'/#/'+p); pg.evaluate("p=>{location.hash='#/'+p;dispatchEvent(new PopStateEvent('popstate'))}",p); pg.wait_for_timeout(900)
    def step(n,f):
        try: f(); 
        except Exception as e: pg.screenshot(path=f'shots/FAIL_{n[:18].replace(" ","_")}.png'); chk(n,False,str(e)[:500])
    pg.goto(B); pg.locator('input[autocomplete=username]').fill('Admin'); pg.locator('input[type=password]').fill('Admin2026'); pg.keyboard.press('Enter'); pg.wait_for_selector('main')
    pg.wait_for_timeout(1500); chk('login',True)
    def create():
        go('inventory'); pg.get_by_role('button',name='Register Product').click(); d=pg.get_by_role('dialog')
        d.locator('input').nth(0).fill(SKU); d.locator('input').nth(1).fill('E2E Test Emulsion සුදු')
        for lab,v in (('Opening Stock (stock units)','20'),('Purchase Price per stock unit (Rs.)','1000'),('Retail Price per stock unit (Rs.)','1600'),('Barcode',SKU+'9')): d.locator(f'label:has-text("{lab}") + input').fill(v)
        d.get_by_role('button',name='Save Product').click(); pg.get_by_text('Product Registered').wait_for(); chk('A create product with opening stock',True)
    step('A create product',create)
    def sizes():
        pg.get_by_placeholder('Search product, SKU').fill(SKU); r=pg.locator('tbody tr').first; r.get_by_role('button',name='Sizes').click(); d=pg.get_by_role('dialog')
        for z,pr in (('250ml','450'),('4L','6000')):
            d.get_by_role('button',name='+ '+z,exact=True).click(); d.locator('label:has-text("retail") input').last.fill(pr)
        d.locator('label:has-text("Barcode of this size") input').first.fill('QTR'+SKU); d.get_by_role('button',name='Save sizes').click(); pg.get_by_text('Sizes saved').wait_for(); chk('B selling sizes saved',True)
    step('B sizes',sizes)
    def drawer():
        go('pos'); pg.get_by_role('button',name='Open drawer').first.click(); pg.get_by_role('dialog').locator('input').first.fill('5000'); pg.get_by_role('dialog').get_by_role('button',name='Open drawer').click(); pg.get_by_role('button',name='Close drawer').wait_for(); chk('open cash drawer',True)
    step('drawer',drawer)
    scan=lambda c:(pg.get_by_placeholder('Scan barcode').fill(c),pg.keyboard.press('Enter'),pg.wait_for_timeout(250))
    def sale():
        scan('QTR'+SKU); chk('B size barcode adds 250ml line',pg.locator('#pos-cart').get_by_text('250ml').count()>=1)
        scan(SKU); d=pg.get_by_role('dialog'); d.locator('input[type=number]').fill('0.5'); d.get_by_role('button',name='Add Custom Qty').click()
        scan(SKU); pg.get_by_role('dialog').get_by_role('button',name='750ml',exact=True).click(); pg.wait_for_timeout(400)
        pg.screenshot(path='shots/pos_cart.png')
        tot=pg.locator('#pos-cart').get_by_text('TOTAL').locator('..').inner_text(); chk('B total 450+800+1200 = 2,450.00','2,450.00' in tot,tot)
        pg.get_by_label('Amount received').fill('3000'); chk('change 550','550.00' in pg.get_by_text('Change to Return').locator('..').inner_text())
        pg.locator('button:has-text("Finalize")').dblclick(); pg.locator('#printable-invoice').wait_for(); t=pg.locator('#printable-invoice').inner_text()
        for w in ('Rangammulla, Waikkala','Nishan Hansana',SKU,'2,450.00','550.00','CASH','සුදු'): chk('A receipt shows '+w,w in t,t)
    step('A sale',sale)
    def prints():
        for f,w in (('58mm',58),('80mm',80),('A4',210)):
            pg.get_by_role('button',name='A4 / PDF' if f=='A4' else f).click(); pg.wait_for_timeout(150)
            pg.evaluate("()=>{window.print=()=>{};}"); pg.get_by_role('button',name='Print / Save PDF').click(); pg.wait_for_timeout(200)
            pg.pdf(path=f'shots/inv_{f}.pdf',prefer_css_page_size=True,print_background=True)
            pg.evaluate("()=>dispatchEvent(new Event('afterprint'))")
            import subprocess; i=subprocess.run(['pdfinfo',f'shots/inv_{f}.pdf'],capture_output=True,text=True).stdout
            pages=int(re.search(r'Pages:\s+(\d+)',i)[1]); mm=float(re.search(r'Page size:\s+([\d.]+)',i)[1])*25.4/72
            chk(f'print {f}: 1 page, width {mm:.0f}mm',pages==1 and abs(mm-w)<1.5,i)
        pg.keyboard.press('Escape')
    step('prints',prints)
    def stock():
        go('inventory'); pg.get_by_placeholder('Search product, SKU').fill(SKU); pg.wait_for_timeout(600); t=pg.locator('tbody tr').first.inner_text(); chk('B 18.5 L left on screen','18.5 L' in t,t)
    step('stock',stock)
    def ret():
        go('pos'); pg.get_by_role('button',name='History').click(); pg.get_by_role('button',name='Return').first.click(); d=pg.get_by_role('dialog').last
        d.locator('input[type=number]').nth(1).fill('0.5'); d.locator('label:has-text("Reason") input').fill('Wrong colour'); pg.screenshot(path='shots/return.png'); d.get_by_role('button',name='Save return').click(); pg.get_by_text('Give the customer Rs. 800.00').wait_for(); chk('E part return pays exact 800.00',True)
        pg.wait_for_timeout(500); pg.keyboard.press('Escape'); pg.wait_for_timeout(400)
    step('E return',ret)
    def offline():
        go('pos'); scan('QTR'+SKU)
        # server receives the bill but the answer is lost
        n={'c':0}
        def lose(rt):
            if rt.request.method=='POST' and n['c']==0: n['c']=1; rt.fetch(); rt.abort()
            else: rt.continue_()
        pg.route('**/api/pos/invoices',lose); pg.locator('button:has-text("Finalize")').click(); pg.get_by_text('Bill saved on this computer').wait_for(); chk('I lost answer: bill kept on the till',pg.evaluate("JSON.parse(localStorage.spc_offline_invoice_queue).length")==1)
        pg.locator('button[title="Cloud sync status"]').click(); pg.wait_for_function("JSON.parse(localStorage.spc_offline_invoice_queue).length===0"); pg.unroute('**/api/pos/invoices')
        tk=pg.evaluate("localStorage.spc_auth_token"); r=pg.evaluate("async([t])=>{const r=await fetch('/api/pos/invoices?branch_id=br_waikkala',{headers:{Authorization:'Bearer '+t}});return (await r.json()).invoices.filter(i=>i.total_cents===45000).length}",[tk]); chk('I billed exactly once',r==1,r)
        cx.set_offline(True); pg.wait_for_timeout(300); scan('QTR'+SKU); pg.locator('button:has-text("Finalize")').click(); pg.wait_for_timeout(400)
        pg.reload(); pg.wait_for_timeout(2500); chk('I offline refresh keeps the till signed in',pg.locator('#pos-cart').count()==1); chk('I offline bill survives refresh',pg.evaluate("JSON.parse(localStorage.spc_offline_invoice_queue).length")==1)
        cx.set_offline(False); pg.wait_for_function("JSON.parse(localStorage.spc_offline_invoice_queue).length===0",timeout=15000); chk('I offline bill sent when internet returns',True)
    step('I offline',offline)
    def imp():
        open('list.csv','w',encoding='utf-8').write('Item Code,Description,Unit,Retail Price,Stock\r\n%s-1,"Putty, white",kg,"1,250.00",10\r\n%s-1,Dup,kg,5,1\r\n%s-2,,,,\r\n'%(SKU,SKU,SKU))
        go('inventory'); pg.get_by_role('button',name='Import',exact=True).click(); d=pg.get_by_role('dialog'); d.locator('input[type=file]').set_input_files('list.csv'); d.get_by_role('button',name='Check 3 rows').click(); d.get_by_text('1 with errors').wait_for(); pg.screenshot(path='shots/import.png'); d.get_by_role('button',name='Save 2 products').click(); pg.get_by_text('Products imported').wait_for(); chk('F CSV import with duplicate and incomplete row',True)
        d.get_by_role('button',name='Undo').first.click(); pg.get_by_text('2 removed, 0 restored').wait_for(); chk('F import undone',True)
        import openpyxl; wb=openpyxl.Workbook(); ws=wb.active; ws.append(['Code','Product Name','UOM','Price']); ws.append([SKU+'-X','Excel paint','L',2500.5]); wb.save('list.xlsx')
        d.get_by_role('button',name='Excel / CSV').click(); d.locator('input[type=file]').set_input_files('list.xlsx'); d.get_by_role('button',name='Check 1 rows').click(); d.get_by_role('button',name='Save 1 products').click(); d.get_by_text('list.xlsx').wait_for(); chk('F Excel import',True); pg.keyboard.press('Escape')
    step('F import',imp)
    def count():
        go('inventory'); pg.get_by_role('button',name='Stock Count').click(); pg.wait_for_timeout(700); pg.get_by_placeholder('Search product, SKU').fill(SKU); pg.get_by_placeholder('Counted').last.fill('7'); pg.get_by_role('button',name='Save count (1)').click(); pg.get_by_text(re.compile('Count CNT-')).wait_for(); chk('stock count saved',True)
    step('count',count)
    def cust():
        go('customers'); pg.get_by_role('button',name='Collect').first.click(); d=pg.get_by_role('dialog'); d.locator('input[type=number]').fill('100'); d.get_by_role('button',name='Record Payment').click(); pg.get_by_text('Issued').wait_for(); chk('C collect credit',True)
        pg.wait_for_timeout(500); pg.get_by_role('button',name='Statement').first.click(); pg.locator('#customer-statement').wait_for(); chk('C customer statement','Payment RCP-' in pg.locator('#customer-statement').inner_text()); pg.screenshot(path='shots/statement.png'); pg.keyboard.press('Escape')
    step('C customers',cust)
    def sup():
        go('suppliers'); pg.get_by_role('button',name='Record Purchase GRN').click(); d=pg.get_by_role('dialog'); d.get_by_placeholder('Supplier Invoice #').fill(SKU); d.get_by_placeholder('Cost per stock unit').fill('900'); d.get_by_role('button',name='Add item').click(); d.get_by_role('button',name=re.compile('Commit GRN')).click(); pg.get_by_text('GRN & FIFO Batch Recorded').wait_for(); chk('purchase saved',True)
        pg.wait_for_timeout(500); pg.get_by_role('button',name='Pay',exact=True).first.click(); d=pg.get_by_role('dialog'); d.locator('input[type=number]').fill('500'); d.get_by_role('button',name='Save Changes').click(); pg.get_by_text('Supplier payment saved').wait_for(); chk('supplier payment saved',True)
    step('suppliers',sup)
    def trf():
        go('transfers'); pg.get_by_role('button',name='New Stock Transfer').click(); d=pg.get_by_role('dialog'); d.locator('select').nth(2).select_option(label=re.compile('E2E') if False else None,index=0) ; d.locator('select').nth(2).select_option('prod_dulux_ws_4l'); d.locator('input[type=number]').fill('2'); d.get_by_role('button',name='Add to transfer').click(); d.get_by_role('button',name='Create Transfer').click(); pg.get_by_text('Transfer Requested').wait_for()
        pg.wait_for_timeout(1200); pg.get_by_role('button',name='Approve').first.click(); pg.wait_for_timeout(1200); pg.get_by_role('button',name='Dispatch Stock').first.click(); pg.wait_for_timeout(1200); pg.get_by_role('button',name='Confirm Receive').first.click(); d=pg.get_by_role('dialog'); pg.screenshot(path='shots/receive.png'); d.locator('input').nth(0).fill('1'); d.locator('input').nth(1).fill('1'); d.get_by_role('button',name='Save').click(); pg.get_by_text('All stock received').wait_for(); chk('D transfer with damage, on screen',True)
    step('D transfer',trf)
    def close():
        go('pos'); pg.get_by_role('button',name='Close drawer').first.click(); d=pg.get_by_role('dialog'); t=d.inner_text(); m=re.search(r'should be there\s*Rs\. ([\d,.]+)',t); 
        # 5000 + 2450 - 800 + 450 + 450 + 100 collected
        chk('drawer expects 7,650.00',m and m[1]=='7,650.00',t); d.locator('input[type=number]').fill('7650'); pg.screenshot(path='shots/drawer.png'); d.get_by_role('button',name='Close drawer').click(); pg.get_by_text('Cash matches exactly').wait_for(); chk('drawer closed exact',True)
    step('drawer close',close)
    real=[e for e in errs if 'ERR_INTERNET' not in e and 'ERR_FAILED' not in e]; chk('no console errors in business flows',not real,real[:6]); errs.clear()
    PAGES=['dashboard','pos','inventory','transfers','customers','suppliers','accounting','reports','loyalty','branches','team','settings']
    for w,h in ((360,740),(390,844),(768,1024),(1024,768),(1366,768),(1920,1080)):
        pg.set_viewport_size({'width':w,'height':h}); over=[]
        for p in PAGES:
            go(p); o=pg.evaluate('document.documentElement.scrollWidth-innerWidth'); b=pg.evaluate("[...document.images].filter(i=>i.complete&&!i.naturalWidth&&i.src).length")
            if o>1 or b or pg.locator('main').inner_text().strip()=='' : over.append((p,o,b))
            if (w in(390,1366)) : pg.screenshot(path=f'shots/{p}_{w}.png')
        chk(f'12 screens at {w}px: no sideways scroll, no broken image',not over,over)
    chk('no console errors on any screen',not errs,errs[:6])
    pg.evaluate("localStorage.spc_auth_token='bad'"); go('reports'); pg.wait_for_timeout(800); chk('expired session returns to sign-in',pg.locator('input[type=password]').count()==1)
    left=pg.evaluate("(async()=>{let n=0;for(const k of await caches.keys())for(const r of await (await caches.open(k)).keys())if(new URL(r.url).pathname.startsWith('/api/'))n++;return n})()"); chk('customer and cost data cleared after sign-out',left==0,left)
print(ok,'passed',bad,'failed')
