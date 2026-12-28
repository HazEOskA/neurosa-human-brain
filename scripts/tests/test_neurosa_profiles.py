"""Run from the NeurOSA checkout with the chosen Hermes tree on PYTHONPATH."""
import json, os, queue, re, secrets, shutil, subprocess, sys, tempfile, threading, traceback
import urllib.request, urllib.error
from contextlib import ExitStack, contextmanager
from pathlib import Path

KEY = "NEUROSA_MEMORY_PROFILE"
ROOT = Path.cwd()
LABELS = ("alpha","beta")


def call(cfg, path, body=None, status=200, prefix=None):
    if prefix is None:
        prefix = "memory-profile/" + cfg["project"] + "/"
    req = urllib.request.Request(cfg["url"]+"/api/v1/"+prefix+path,
            headers={"Authorization":"Bearer "+cfg["token"],"Content-Type":"application/json"},
            data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=6) as res:
            assert res.status == status, (path,res.status,status)
            return json.load(res)
    except urllib.error.HTTPError as e:
        with e:
            assert e.code == status, (path,e.code,status)


@contextmanager
def serve(tmp, name, tokens):
    env = {k:v for k,v in os.environ.items() if k.upper() in
           ("PATH","SYSTEMROOT","WINDIR","TEMP","TMP","LANG","HOME","USERPROFILE")}
    grants = {k:dict(projectId=k,read=True,write=True) for k in LABELS}
    rows = [dict(token=val,agentId=who,scopes=["memory:read","memory:write","brain:read"],
             projectAccess=access) for (who,val),access in zip(tokens.items(),
             [[grants[name]],"legacy-all",list(grants.values()),[grants["beta" if name=="alpha" else "alpha"]]])]
    creds = tmp/(name+".json")
    creds.write_text(json.dumps(rows),encoding="utf-8")
    env.update(NEUROSA_API_PORT="0",NEUROSA_API_HOST="127.0.0.1",NEUROSA_ALLOW_REMOTE="false",
               NEUROSA_DATABASE_PATH=str(tmp/(name+".db")),NEUROSA_CREDENTIALS_FILE=str(creds))
    with subprocess.Popen(["node","--import","tsx","apps/brain-api/src/server.ts"],cwd=ROOT,
             stdout=subprocess.PIPE,env=env,text=True,encoding="utf-8") as proc:
        try:
            q = queue.Queue()
            def reader():
                for line in proc.stdout:
                    m = re.search("http://127[.]0[.]0[.]1:[0-9]+",line)
                    if m: q.put(m.group())
                q.put(None)
            t=threading.Thread(target=reader,daemon=True)
            t.start()
            url=q.get(timeout=25)
            assert url and proc.poll() is None
            yield dict(url=url,token=tokens["own"],project=name)
        finally:
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=10)
            t.join(2)


def server_checks(cfg,tokens,other):
    name=cfg["project"]
    assert call(cfg,"brain/status")["ledgerValid"]
    for bad in ("legacy","multi","foreign"):
        denied=dict(cfg,token=tokens[bad])
        call(denied,"brain/recall",dict(query="needle"),403)
        call(denied,"brain/remember",dict(content="reject",title="reject",kind="event",projectId=name),403)
    call(dict(cfg,token=other["token"]),"brain/status",status=401)
    call(cfg,"brain/remember",dict(content="reject",title="reject",kind="event",projectId=other["project"]),403)
    call(cfg,"brain/recall",dict(query="needle",legacyProjectId=other["project"]),403)
    # Second project on the SAME database, including pinned context.
    foreign=dict(cfg,project=other["project"],token=tokens["foreign"])
    call(foreign,"brain/remember",dict(content="privateforeign privatequery",title="privateforeign",
         pinned=True,kind="event",projectId=other["project"]),201)
    doc=call(foreign,"brain/recall",dict(query="privatequery"))["memories"][0]["document"]
    call(cfg,"documents/"+doc["documentId"],status=403)
    for core in (True,False):
        assert "privateforeign" not in json.dumps(call(cfg,"brain/recall",dict(query="privatequery",includeCore=core)))
    legacy = dict(cfg,token=tokens["legacy"])
    assert "privateforeign" in json.dumps(call(legacy,"brain/recall",dict(query="privatequery"),prefix=""))
    assert "privateforeign" not in json.dumps(call(legacy,"brain/recall",
        dict(query="privatequery",legacyProjectId=name),prefix=""))
    print("PASS server scope, pinned, foreign document, legacy compatibility",name, flush=True)


def save(home,cfg):
    (home/".env").write_text("" if cfg is None else KEY+"='"+json.dumps(cfg)+"'\n",encoding="utf-8")


def child(tmp,mode,stage):
    import hermes_sdk
    print("SDK", Path(hermes_sdk.__file__).resolve().parents[1].name, "mode",mode,stage,flush=True)
    assert Path(hermes_sdk.__file__).resolve().parents[1] == Path(os.environ["PYTHONPATH"]).resolve()
    from plugins.memory import load_memory_provider
    from hermes_cli import plugins
    from hermes_cli.plugin_host import is_hosted_object
    from agent.runtime_scope import bind_profile_scope
    def scope(k):
        return bind_profile_scope(tmp/k,hydrate_secrets=False,defer_terminal=True)
    managers=[]
    providers={}
    def tool(p,op,**args):
        d=json.loads(p.handle_tool_call("neurosa_"+op,args))
        assert d["ok"], (op,d["code"])
        return d["result"]
    try:
        for name in LABELS:
            with scope(name):
                managers.append(plugins.get_plugin_manager())
                p=load_memory_provider("neurosa-memory")
                assert p is not None, "loader refused"
                assert is_hosted_object(p) == (mode in ("host", "stock-host"))
                providers[name]=p
                if mode in ("stock", "stock-host"):
                    assert not p.is_available()
                    assert not p.prefetch("marker"+name)
                    for op in ("status", "remember", "recall", "document"):
                        response = json.loads(p.handle_tool_call("neurosa_"+op, {"content":"blockedmissing"}))
                        assert not response["ok"] and response["code"] == "NO_TOKEN", op
                    print("STOCK BLOCKED as expected: no SDK reader",name,flush=True)
                    continue
                assert p.is_available(), name+" unavailable"
                assert tool(p,"status")["ledgerValid"]
                p.initialize("osapair")
                if stage=="first":
                    p.sync_turn("opening"+name,"reply"+name)
                    tool(p,"remember",content="marker"+name,pinned=True)
                if stage=="resume":
                    assert "opening"+name in p.prefetch("opening"+name)
                    p.sync_turn("resume"+name,"answer"+name)
                p.on_session_end([])
        if mode in ("stock", "stock-host"): return
        assert providers["alpha"] is not providers["beta"]
        for name,other in (LABELS,LABELS[::-1]):
            with scope(name):
                p=providers[name]
                for prefix in (["opening","reply","marker"]+([] if stage=="first" else ["resume","answer"])):
                    word=prefix+name
                    hits=tool(p,"recall",query=word,include_core=False)["memories"]
                    assert [x["document"]["content"] for x in hits]==[word], (name,prefix)
                    assert word in json.dumps(tool(p,"document",document_id=hits[0]["document"]["documentId"]))
                    assert word in p.prefetch(word)
                    for core in (True,False):
                        result=tool(p,"recall",query=prefix+other,include_core=core)
                        result.pop("query",None)
                        data=json.dumps(result)
                        assert prefix+other not in data and not result.get("memories",[]) and "privateforeign" not in data and "marker"+other not in data, (name,prefix,core,data[:450])
                assert not json.loads(p.handle_tool_call("neurosa_remember",dict(content="x",project_id=other)))["ok"]
                print("PASS isolated lifecycle and four tools",name,stage,flush=True)
        if stage=="verify":
            for name in LABELS:
                cfg=json.loads((tmp/name/".env").read_text().split("=",1)[1].strip().strip("'"))
                cfg.pop("token")
                save(tmp/name,cfg)
                with scope(name):
                    p=providers[name]
                    assert not p.is_available()
                    assert not json.loads(p.handle_tool_call("neurosa_remember",dict(content="blockedmissing"+name)))["ok"]
                    assert not p.prefetch("marker"+name)
                    print("PASS missing token, ambient ignored, read/write refused",name,flush=True)
                save(tmp/name,None)
                with scope(name):
                    assert not providers[name].is_available(), "ambient fallback: "+name
                    assert not providers[name].prefetch("marker"+name)
                    print("PASS revoked, ambient decoy ignored", name,flush=True)
    finally:
        for name,p in providers.items():
            with scope(name):
                p.shutdown()
        for mgr in managers:
            mgr.unload()
            if host:=mgr._running_plugin_host(): host.shutdown()


def run(tmp,mode):
    env={k:v for k,v in os.environ.items() if k.upper() in
        ("PATH","SYSTEMROOT","WINDIR","TEMP","TMP","LANG","PYTHONPATH","LOCALAPPDATA","APPDATA",
         "PROGRAMDATA","PROGRAMFILES","COMSPEC","PATHEXT","SYSTEMDRIVE","USERPROFILE","HOME")}
    env.update(NO_PROXY="*",PYTHONUTF8="1",PYTHONDONTWRITEBYTECODE="1",DO_NOT_TRACK="1",
            HF_HUB_OFFLINE="1",HERMES_HOME=str(tmp/"alpha"),HERMES_BUNDLED_PLUGINS=str(tmp/"empty"))
    (tmp/"empty").mkdir()
    tokens={name:{who:secrets.token_urlsafe(32) for who in ("own","legacy","multi","foreign")} for name in LABELS}
    for name in LABELS:
        home=tmp/name
        shutil.copytree(ROOT/"plugins/neurosa-memory",home/"plugins/neurosa-memory")
        isolation="host" if mode in ("host", "stock-host") else "in_process"
        (home/"config.yaml").write_text(f"plugins:\n  enabled: [neurosa-memory]\n  isolation: {isolation}\nmemory:\n  provider: neurosa-memory\n",encoding="utf-8")
    for stage in (["first"] if mode in ("stock", "stock-host") else ["first","resume","verify"]):
        with ExitStack() as stack:
            configs={n:stack.enter_context(serve(tmp,n,tokens[n])) for n in LABELS}
            assert configs["alpha"]["url"]!=configs["beta"]["url"]
            print("Two Brain APIs",stage,*[x["url"] for x in configs.values()],flush=True)
            for name,other in (LABELS,LABELS[::-1]):
                if stage=="first": server_checks(configs[name],tokens[name],configs[other])
                save(tmp/name,configs[name])
            env[KEY]=json.dumps(configs["alpha"])
            env.update(NEUROSA_API_URL=configs["alpha"]["url"],NEUROSA_API_TOKEN=tokens["alpha"]["own"],
                       NEUROSA_PROJECT_ID="alpha")
            res=subprocess.run([sys.executable,"-B",str(Path(__file__).resolve()),"child",str(tmp),mode,stage],
                cwd=tmp,env=env,text=True,capture_output=True,encoding="utf-8",errors="replace",timeout=65)
            out=res.stdout+res.stderr
            assert not any(token in out for row in tokens.values() for token in row.values()), "secret in client logs"
            print(out[-2600:],flush=True)
            if res.returncode: raise RuntimeError("child failed")
            if mode not in ("stock", "stock-host"):
                for name in LABELS:
                    assert call(configs[name],"sessions/osapair")["status"]=="COMPLETED"
                    assert call(configs[name],"brain/status")["ledgerValid"]
    if mode in ("stock", "stock-host"):
        print("FINISHED", mode, "provider unavailable as expected")
        return
    import sqlite3
    for name,other in (LABELS,LABELS[::-1]):
        with sqlite3.connect((tmp/(name+".db")).as_uri()+"?mode=ro",uri=True) as db:
            rows=[row[0] for row in db.execute("SELECT content FROM documents")]
            assert any("marker"+name in s for s in rows)
            assert all("blockedmissing" not in s and all(prefix+other not in s for prefix in ("opening","reply","marker","resume","answer")) for s in rows)
            print("PASS SQLite own marker, zero foreign writes or missing-token writes",name)
    print("FINISHED",mode)


if __name__=="__main__":
    if sys.argv[1]=="child":
        child(Path(sys.argv[2]),*sys.argv[3:])
    else:
        with tempfile.TemporaryDirectory() as work:
            run(Path(work),sys.argv[1])
