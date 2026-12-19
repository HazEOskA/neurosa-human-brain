"""Run from ui with Python Playwright, Node 24 and the N5/N7 repository root."""
import json, os, subprocess, sys, uuid, urllib.request, urllib.error
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
backend = sys.argv[1] if len(sys.argv)>1 else '..'
demo=subprocess.Popen(['node','local.mjs',backend],stdout=subprocess.PIPE,text=True)
mcp=None
try:
    for line in demo.stdout:
        if line.startswith('STARTER_MCP '): config=Path(line.strip().split(' ',1)[1])
        if line.startswith('OPEN '): url=line.split()[1]
        if line.startswith('PAIR '): pair=line.split()[1];break
    raw=config.read_text()
    entry=json.loads(raw)['mcpServers']['neurosa-readonly']
    file=Path(entry['args'][-1])
    env=dict(line.split('=',1) for line in file.read_text().splitlines())
    token=env['NEUROSA_API_TOKEN']
    assert token not in raw and 'env' not in entry
    assert os.name=='nt' or file.stat().st_mode & 0o077==0
    assert env['NEUROSA_API_PROFILE']=='n8-history'
    print('PASS private reader env, token absent from MCP config')
    marker='N5Starter'+uuid.uuid4().hex[:12]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('N5_CHROME'))
        a=browser.new_page()
        a.route('https://fonts.**',lambda route:route.abort())
        a.goto(url,wait_until='domcontentloaded',timeout=60000)
        a.wait_for_function("performance.getEntriesByType('resource').some(r=>r.name.endsWith('/bridge/state'))")
        a.get_by_placeholder('Kod PAIR').fill(pair)
        a.get_by_role('button',name='Połącz',exact=True).click()
        a.get_by_placeholder('Nowa obserwacja').fill(marker)
        a.get_by_role('button',name='Zapisz w Brain API').click()
        expect(a.locator('output').first).to_contain_text("Zapis potwierdzony")
        assert token not in a.content()
        browser.close()
    print('PASS browser write via operator')
    observation=marker
    marker="NEUROSA_DEMO_CANARY_20261218"
    for f in ['examples/http.mjs','examples/read-memory.ts']:
        data=json.loads(subprocess.check_output(['node','starter/'+f],env=dict(PATH=os.environ['PATH'],**env,NEUROSA_QUERY=marker)))
        ctx=data.get('context',data)
        assert marker in json.dumps(ctx) and ctx['references']
        print('PASS reader',f)
    mcp=subprocess.Popen([entry['command'],*entry['args']],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    def rpc(method,params):
        mcp.stdin.write(json.dumps(dict(jsonrpc='2.0',id=1,method=method,params=params))+'\n');mcp.stdin.flush()
        return json.loads(mcp.stdout.readline())
    assert 'result' in rpc('initialize',dict(protocolVersion='2025-06-18',capabilities={},clientInfo=dict(name='n5',version='1')))
    mcp.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    assert {t['name'] for t in rpc('tools/list',{})['result']['tools']}=={'neurosa_status','neurosa_recall'}
    def call(name,**args):return rpc('tools/call',dict(name='neurosa_'+name,arguments=args))
    assert call('status')['result']['structuredContent']['ledgerValid']
    data=call('recall',query=marker)['result']['structuredContent']
    assert marker in data['text'] and data['references'] and data['mode']=='HISTORY'
    seen=call('recall',query=observation)['result']['structuredContent']
    print('observation present fields', [k for k,v in seen.items() if observation in str(v)])
    assert observation in seen['text'] and seen['references']
    assert data['projectId']=='demo-a' and 'ForeignMarker' not in call('recall',query='ForeignMarker')['result']['structuredContent']['text']
    assert call('remember')['error']['code']==-32602
    print('PASS generated MCP config, two tools, HISTORY and provenance, write tool denied')
    for path,body in [('brain/remember',dict(title='Denied',content='Blocked',projectId='demo-a')),('sessions',dict(sessionId='blocked',projectId='demo-a',provider='osa')),('brain/recall',dict(query='ForeignMarker',projectId='demo-b',mode='CURRENT')),('projects/demo-a/stop',dict(reason='Denied'))]:
        request=urllib.request.Request(env['NEUROSA_API_URL']+'/api/v1/'+path,data=json.dumps(body).encode(),headers={'Authorization':'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':str(uuid.uuid4())})
        try:urllib.request.urlopen(request,timeout=5);raise AssertionError(path)
        except urllib.error.HTTPError as error:assert error.code==403,(path,error.code)
        print('PASS 403',path)
finally:
    if mcp:mcp.terminate();mcp.wait(timeout=10)
    demo.terminate();demo.wait(timeout=15)
assert not config.exists() and not file.exists()
print('PASS temporary config removed')
