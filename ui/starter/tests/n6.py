"""Run from ui with Python Playwright, Node 24 and the N6/N7 repository root."""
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
        browser=getattr(pw,os.getenv("ENGINE","chromium")).launch(executable_path=os.getenv("N5_CHROME") if os.getenv("ENGINE","chromium")=="chromium" else None)
        a=browser.new_page()
        a.route('https://fonts.**',lambda route:route.abort())
        a.goto(url,wait_until='domcontentloaded',timeout=60000)
        a.wait_for_function("performance.getEntriesByType('resource').some(r=>r.name.endsWith('/bridge/state'))")
        def post(op,data):
            return a.evaluate("""async ([op,data])=>(await fetch('/bridge/agents/'+op,{method:'POST',headers:{'X-Neurosa':'local','Content-Type':'application/json'},body:JSON.stringify(data)})).status""",[op,data])
        assert post("list",{})==401
        a.get_by_placeholder('Kod PAIR').fill(pair)
        a.get_by_role('button',name='Połącz',exact=True).click()
        panel=a.get_by_role('region',name='Agenci MCP')
        expect(panel).to_contain_text('Starter',timeout=15000)
        assert post("create",dict(name="bad",role="writer"))==400
        assert post("create",dict(name="bad",role="reader",projectId="demo-b"))==400
        assert post("create",dict(name="starter",role="reader"))==409
        print("PASS pair, role confirmation, scope, duplicate")
        a.on("dialog",lambda d:d.accept())
        a.set_viewport_size({"width":390,"height":844})
        for writer in [False,True]:
            name='Autor' if writer else 'Czytelnik'
            panel.get_by_placeholder("Nazwa agenta").fill(name)
            if writer:panel.get_by_role("checkbox").check()
            panel.get_by_text("Dodaj agenta").click()
            card=panel.get_by_role("article",name=name)
            config=json.loads(card.get_by_label("JSON MCP").input_value(timeout=10000))
            entry=next(iter(config['mcpServers'].values()))
            path=Path(entry["args"][-1])
            env=dict(line.split('=',1) for line in path.read_text().splitlines())
            token=env["NEUROSA_API_TOKEN"]
            assert token not in a.content()+json.dumps(config)
            assert card.bounding_box()['width']<=390
            with a.expect_response("**/bridge/agents/test",timeout=18000) as response:
                card.get_by_text("Testuj MCP").click()
            assert response.value.status==200,response.value.status
            expect(card).to_contain_text("Odczyt MCP")
            print("PASS mobile + MCP probe",name)
            def api(route,body):
                req=urllib.request.Request(env['NEUROSA_API_URL']+'/api/v1/'+route,data=json.dumps(body).encode(),headers={'Authorization':'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':str(uuid.uuid4())})
                try:return urllib.request.urlopen(req,timeout=5).status
                except urllib.error.HTTPError as error:return error.code
            assert api('projects/demo-a/stop',dict(reason='Denied'))==403
            assert api('brain/recall',dict(query='ForeignMarker',projectId='demo-b',mode='CURRENT'))==403
            def save():return api('brain/remember',dict(title='Observation',content=marker,projectId='demo-a',kind='observation'))
            status=save()
            assert status in ([200,201] if writer else [403]),status
            mcp=subprocess.Popen([entry['command'],*entry['args']],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
            def rpc(method,params):
                mcp.stdin.write(json.dumps(dict(jsonrpc='2.0',id=1,method=method,params=params))+'\n');mcp.stdin.flush()
                return json.loads(mcp.stdout.readline())
            assert 'result' in rpc('initialize',dict(protocolVersion='2025-06-18',capabilities={},clientInfo=dict(name='n6',version='1')))
            mcp.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
            def recall():return rpc('tools/call',dict(name='neurosa_recall',arguments=dict(query='NeurOSA',**(dict(projectId='demo-a',mode='CURRENT') if writer else {}))))
            assert 'NEUROSA_DEMO_CANARY' in json.dumps(recall())
            card.get_by_text('Cofnij dostęp').click()
            expect(card).to_contain_text('Dostęp cofnięty')
            assert not path.exists() and save()==401
            denied=recall()
            assert denied.get('result',{}).get('isError') or 'error' in denied
            mcp.terminate();mcp.wait(timeout=10);mcp=None
            print('PASS write status',status,'foreign + STOP denied, live MCP revoked, HTTP 401, env removed')
        browser.close()
finally:
    if mcp:mcp.terminate();mcp.wait(timeout=10)
    demo.terminate();demo.wait(timeout=15)
