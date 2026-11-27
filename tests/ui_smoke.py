"""Browser smoke test of the DSM-shaped CGI URL with fixture API responses."""
import json
import os
import io
import re
import tarfile
from pathlib import Path
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
web=root/'frpc-manager/web'
draft=(root/'spk/source/etc/frpc.toml.default').read_text()
writes=[]
errors=[]
login_state='admin'
requests=[]
template=Path(os.environ.get('FRPC_PANEL_TEMPLATE',web/'index.html'))
preview=os.environ.get('FRPC_UI_SCREENSHOTS')
tag='v20260101.1'  # fixture unless testing a real built SPK
packed={}
if os.environ.get('FRPC_TEST_SPK'):
    with tarfile.open(os.environ['FRPC_TEST_SPK']) as spk:
        tag='v'+re.search(r'^version="(\d{8}\.[1-9]\d*)"$',spk.extractfile('INFO').read().decode(),re.M)[1]
        with tarfile.open(fileobj=io.BytesIO(spk.extractfile('package.tgz').read())) as payload:
            packed={m.name:payload.extractfile(m).read() for m in payload if m.isfile() and m.name.startswith('ui/session-v1/')}
names=['office-dashboard','media-library','dns-forward','files-sync','home-automation','git-service']+['proxy-'+str(i) for i in range(6,24)]
def serve(route):
    url=urlparse(route.request.url)
    assert 'test-session-token' not in route.request.url
    if url.path=='/webman/login.cgi':
        assert 'x-syno-token' not in route.request.headers
        return route.fulfill(json={'success':login_state!='expired','SynoToken':'test-session-token' if login_state!='expired' else ''})
    path=parse_qs(url.query).get('route',[None])[0]
    if path is None:
        asset_name='entry.html' if url.path.endswith('/manager.cgi') else url.path.rsplit('/',1)[-1]
        asset=(root/'spk/source/ui/session-v1' if asset_name in ('entry.html','session.js') else web)/asset_name
        if asset_name!='entry.html':assert url.path.startswith('/webman/3rdparty/frpc/session-v1/'+tag+'/')
        key='ui/session-v1/'+('' if asset_name=='entry.html' else tag+'/')+asset_name
        body=packed[key] if packed else asset.read_bytes().replace(b'__BUILD_TAG__',tag.encode())
        return route.fulfill(body=body,content_type={'.css':'text/css','.js':'text/javascript','.html':'text/html'}[asset.suffix])
    requests.append(path)
    if login_state=='expired':return route.fulfill(status=401,json={'error':'session required'})
    assert route.request.headers.get('x-syno-token')=='test-session-token'
    if login_state=='ordinary':return route.fulfill(status=403,json={'error':'forbidden'})
    if path=='/':return route.fulfill(body=template.read_bytes(),content_type='text/html')
    if path=='/api/config' and route.request.method=='POST':
        assert route.request.headers['x-frpc-ui']=='1'
        writes.append(route.request.post_data_json)
        data={'revision':'updated'}
    elif path=='/api/config':data={'config':draft,'revision':'original'}
    elif path=='/api/proxy/status':data={'tcp':[{'name':name,'status':'running'} for name in names if name!=names[2]],'udp':[{'name':names[2],'status':'running'}]}
    else:data={'running':True,'enabled':True,'uptime_seconds':183600}
    route.fulfill(body=json.dumps(data),content_type='application/json')

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    page=browser.new_page(viewport={'width':1440,'height':900},locale='zh-TW');page.on('pageerror',lambda err:errors.append(str(err)))
    page.route('https://nas.test:5001/**',serve)
    launcher='https://nas.test:5001/webman/3rdparty/frpc/manager.cgi'
    for login_state, message in [('expired','没有有效'),('ordinary','403')]:
        requests.clear();page.goto(launcher,wait_until='networkidle')
        assert message in page.locator('#signin-state').text_content()
        assert page.locator('.signin-card #build-version').inner_text()==tag
        assert requests==['/'] and page.locator('#view-main').count()==0
    login_state='admin';page.goto(launcher,wait_until='networkidle')
    page.wait_for_function("!document.getElementById('signin-state')")
    assert page.locator('.brand #build-version').inner_text()==tag
    assert page.locator('.brand #build-version').count()==1 and page.locator('.topbar #build-version').count()==0
    language=page.get_by_role('combobox',name='選擇語言')
    selector=page.locator('#lang-select')
    labels=selector.locator('option')
    native_names=['简体中文','繁體中文','English','日本語']
    assert selector.input_value()=='auto'
    assert labels.all_text_contents()==['自動',*native_names]
    language.focus();page.keyboard.press('ArrowDown')
    assert page.locator('html').get_attribute('lang')=='zh-CN'
    assert labels.all_text_contents()==['自动',*native_names]
    for mode,auto in [('ja','自動'),('en','Auto'),('zh-TW','自動')]:
        selector.select_option(mode)
        assert labels.all_text_contents()==[auto,*native_names]
        assert selector.input_value()==mode
    language.focus();page.keyboard.press('Home')
    assert selector.input_value()=='auto' and page.locator('html').get_attribute('lang')=='zh-TW'
    assert page.locator('#tab-overview').is_visible() and page.locator('.tab[aria-current=page]').get_attribute('data-tab')=='overview'
    page.locator('[data-tab=basic]').click()
    assert page.locator('#cfg-serverAddr').is_enabled()
    page.locator('#cfg-serverAddr').fill('localhost')
    page.locator('[data-tab=rawconf]').click()
    raw=page.locator('#raw-config-editor')
    assert 'serverAddr = "localhost"' in raw.input_value()
    advanced=raw.input_value()+'\n# preserve comment\n[[visitors]]\nname = "demo"\n'
    for i in range(24):
        advanced+="\n[[proxies]] # service\nname = '"+names[i]+"'\ntype = '"+('udp' if i==2 else 'tcp')+"'\nlocalIP = '192.0.2."+str(i+1)+"'\nlocalPort  =  "+str(7000+i)+"  # keep spacing\nremotePort = "+str(17000+i)+"\n[proxies.transport]\nuseCompression = true\nbandwidthLimit = '1MB'\n"
    raw.fill(advanced)
    page.locator('button[onclick="saveConfig()"]').click()
    page.wait_for_function("document.querySelector('.toast-success') !== null")
    assert writes[-1]['config']==advanced
    page.locator('[data-tab=basic]').click()
    assert page.locator('#cfg-serverAddr').is_enabled()
    assert page.locator('#proxy-tbody .btn-edit:enabled').count()==24
    assert page.locator('#proxy-tbody .health-dot[data-health="on"]').count()==24
    assert page.locator('#proxy-health').count()==0 and 'proxy-0: running' not in page.locator('body').inner_text()
    page.locator('[data-tab=rawconf]').click()
    assert raw.input_value()==advanced
    page.locator('[data-tab=overview]').click()
    assert page.locator('#rules-metric').inner_text()=='24' and page.locator('#online-metric').inner_text()=='24'
    assert page.locator('#rules-detail').inner_text()=='已啟用 24 條'
    if preview:
        Path(preview).mkdir(parents=True,exist_ok=True)
        page.locator('.toast').evaluate_all('(els)=>els.forEach(e=>e.remove())')
        page.screenshot(path=str(Path(preview)/'frpc-console-desktop.png'))
    for width in (1440,768,760,375,320,390):
        page.set_viewport_size({'width':width,'height':844})
        version=page.locator('#build-version').bounding_box()
        subtitle=page.locator('.brand small').bounding_box()
        assert version['y']>=subtitle['y']+subtitle['height']-1 and abs(version['x']-subtitle['x'])<1
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert language.evaluate("""s=>{
            const r=s.getBoundingClientRect(), icon=s.parentElement.querySelector('svg').getBoundingClientRect();
            return r.width>=44 && r.height>=44 && getComputedStyle(s).opacity==='0' && icon.width>0 &&
                document.elementFromPoint(icon.x+icon.width/2,icon.y+icon.height/2)===s;
        }""")
    if preview:page.screenshot(path=str(Path(preview)/'frpc-console-mobile.png'))
    query=page.locator('#rule-search');proto=page.locator('#proto-filter')
    proto.select_option('udp')
    assert page.locator('#proxy-tbody tr[data-index]:visible').count()==1
    query.fill('missing')
    assert page.locator('.filter-empty').is_visible() and page.locator('#listed-count').inner_text()=='0 / 24'
    proto.select_option('');query.fill('17012')
    result=page.locator('#proxy-tbody tr:visible')
    assert result.count()==1 and result.get_attribute('data-index')=='12'
    assert len(writes)==1
    result.locator('.btn-edit').click()
    assert page.locator('#proxy-name').input_value()=='proxy-12'
    page.locator('#proxy-localPort').fill('8900')
    with page.expect_response(lambda r: r.request.method=='POST' and 'config' in r.url):
        page.locator('button[onclick="saveProxy()"]').click()
    page.locator('#view-main').wait_for(state='visible')
    assert writes[-1]['config']==advanced.replace('localPort  =  7012 ', 'localPort  =  8900 ')
    assert 'apply' not in writes[-1]
    query.fill('')
    page.locator('#proxy-tbody tr').nth(2).locator('.switch').uncheck()
    assert page.locator('.dirty-label').is_visible() and page.locator('#rules-detail').inner_text()=='已啟用 23 條'
    page.locator('#lang-select').select_option('en')
    assert page.locator('#page-name').inner_text()=='Proxy overview'
    assert page.locator('#rules-detail').inner_text()=='23 enabled'
    page.locator('[data-tab=logs]').click();assert page.locator('#log-area').is_visible()
    assert len(writes)==2
    # A touch viewport enables native mobile picker semantics without altering the DSM form.
    phone=browser.new_page(viewport={'width':360,'height':800},is_mobile=True,has_touch=True,device_scale_factor=2,locale='zh-TW')
    phone.route('https://nas.test:5001/**',serve);phone.goto(launcher,wait_until='networkidle')
    picker=phone.get_by_role('combobox',name='選擇語言')
    picker.tap();picker.select_option('ja')
    assert phone.locator('html').get_attribute('lang')=='ja'
    phone.reload(wait_until='networkidle')
    assert phone.get_by_role('combobox',name='言語を選択').input_value()=='ja'
    assert phone.locator('.brand #build-version').inner_text()==tag
    def change_browser(*preferences):
        phone.evaluate("""prefs=>{
            Object.defineProperty(navigator,'languages',{value:prefs,configurable:true});
            Object.defineProperty(navigator,'language',{value:prefs[0],configurable:true});
            window.dispatchEvent(new Event('languagechange'));
        }""",list(preferences))
    change_browser('en-GB')
    assert phone.locator('html').get_attribute('lang')=='ja'  # manual override
    mobile_picker=phone.locator('#lang-select')
    mobile_picker.select_option('auto')
    for prefs,expected,auto in [
        (('en-GB',),'en','Auto'),(('fr-FR','zh-HK'),'zh-TW','自動'),
        (('zh-Hans-HK',),'zh-CN','自动'),(('ja-JP',),'ja','自動'),(('fr-FR',),'en','Auto')]:
        change_browser(*prefs)
        assert mobile_picker.input_value()=='auto'
        assert phone.locator('html').get_attribute('lang')==expected
        assert mobile_picker.locator('option').all_text_contents()==[auto,*native_names]
    phone.reload(wait_until='networkidle')
    assert mobile_picker.input_value()=='auto' and phone.locator('html').get_attribute('lang')=='zh-TW'
    phone.close()
    assert not errors,errors
    browser.close()
    print('PASS: DSM admin bootstrap/denial, 24-rule overview, search + protocol filters, mobile editing, lossless save, pending edits, localization and logs')

