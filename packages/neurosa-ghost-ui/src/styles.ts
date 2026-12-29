/**
 * Stylesheet of the original Ghost Memory Lab (reference/index.html), one rule per line.
 * Changed for embedding only: :root/body became the shadow host and .ghost-root, viewport
 * queries became container queries, and the import dialog sits above host navigation.
 */
export const GHOST_CSS = `:host{all:initial;display:block;color-scheme:dark;--bg:#060b12;--panel:#0b141f;--line:#213343;--muted:#91a5b7;--text:#e7f4ff;--cyan:#66e8f4;--gold:#e5b26e;--violet:#a79af4;--green:#76d6a5}
*{box-sizing:border-box}
.ghost-root{background:radial-gradient(ellipse at 60% 0%,#102334 0,transparent 45%),var(--bg);color:var(--text);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;container:ghost/inline-size}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer}
button:disabled{opacity:.45;cursor:not-allowed}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,canvas:focus-visible{outline:2px solid var(--cyan);outline-offset:3px}
button,.control,select,input,textarea{border:1px solid var(--line);border-radius:8px;background:#0b1722;padding:10px 12px}
button:hover{border-color:var(--cyan);background:#102b38}
button.primary{color:#06151a;background:var(--cyan);border-color:var(--cyan);font-weight:750}
button.primary:hover{background:#a2f6ff}
button.danger{color:#e3b1a3}
button.small{font-size:12px;padding:7px 10px}
h1,h2,h3,p{margin:0}
h1{font-size:24px;letter-spacing:-.7px}
h2{font-size:15px;letter-spacing:.02em}
h3{font-size:13px}
small,.muted{color:var(--muted)}
.mono,.eyebrow,.tag,.stat-label,.overline{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;letter-spacing:.09em}
.eyebrow,.overline{color:var(--cyan);text-transform:uppercase}
.shell{max-width:1600px;margin:auto;padding:20px 24px 24px}
.header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:20px}
.brand{display:flex;align-items:center;gap:12px}
.logo{width:46px;height:46px;border:1px solid #34718a;border-radius:12px;display:grid;place-items:center;box-shadow:0 0 25px #21e4ff18;background:linear-gradient(145deg,#173444,#07111c)}
.logo svg{width:33px;height:33px}
.status{border:1px solid #87683e;background:#2c2317;color:#f2c88a;padding:7px 11px;border-radius:7px;font:700 11px ui-monospace,monospace;letter-spacing:.04em}
.notice{display:flex;align-items:flex-start;gap:10px;border:1px solid #52442f;border-radius:10px;background:#17170f;padding:12px 14px;color:#e4cda2;font-size:12px;margin-bottom:16px}
.notice strong{color:#ffdc9c}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px}
.stat{background:linear-gradient(145deg,#101d28,#0a121b);border:1px solid var(--line);border-radius:10px;padding:12px 15px}
.stat-label{color:var(--muted);text-transform:uppercase}
.stat-val{font-size:28px;font-weight:650;font-variant-numeric:tabular-nums;line-height:1.2;margin:5px 0}
.stat-note{font-size:11px;color:var(--muted)}
.layout{display:grid;grid-template-columns:260px minmax(0,1fr) 300px;gap:12px;align-items:start}
.panel{border:1px solid var(--line);border-radius:12px;background:linear-gradient(150deg,#0d1822,#0a111a);overflow:hidden}
.panel-head{padding:14px 15px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:8px}
.panel-body{padding:14px 15px}
.left,.right{display:grid;gap:12px}
.field{display:grid;gap:6px;margin-bottom:12px}
.field label{font-size:12px;font-weight:600;color:#b9c9d6}
.field input,.field select{width:100%;min-width:0}
.source-list{display:grid;gap:6px}
.source-check{display:flex;align-items:center;gap:9px;padding:8px 8px;border:1px solid transparent;border-radius:7px;color:#d4e4ee;cursor:pointer;font-size:12px}
.source-check:hover{border-color:var(--line);background:#15212b}
.source-check input{accent-color:var(--cyan);margin:0;width:16px;height:16px}
.dot{width:9px;height:9px;border-radius:50%;display:inline-block;background:var(--color);box-shadow:0 0 10px var(--color);flex:none}
.source-check .count{margin-left:auto;color:var(--muted);font:11px ui-monospace,monospace}
.buttons{display:flex;gap:8px;flex-wrap:wrap}
.buttons>*{flex:1;white-space:nowrap}
.full{width:100%;margin-top:8px}
.brain-panel{min-width:0}
.brain-head{padding:15px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--line)}
.brain-head h2{font-size:18px}
.brain-head p{font-size:11px;color:var(--muted);margin-top:3px}
.live{font:10px ui-monospace,monospace;color:var(--cyan);display:flex;align-items:center;gap:6px;white-space:nowrap}
.live i{width:7px;height:7px;border-radius:50%;background:var(--cyan);box-shadow:0 0 10px var(--cyan)}
.viewport{height:clamp(360px,49cqw,560px);position:relative;background:radial-gradient(ellipse at 50% 46%,#0b2637 0%,#060f1b 50%,#060b12 80%);overflow:hidden}
.viewport:before{content:"";position:absolute;inset:0;pointer-events:none;background-image:linear-gradient(#69bdff08 1px,transparent 1px),linear-gradient(90deg,#69bdff08 1px,transparent 1px);background-size:35px 35px;mask-image:radial-gradient(ellipse,black,transparent 85%)}
#brain{position:relative;display:block;width:100%;height:100%;touch-action:none;cursor:grab}
#brain:active{cursor:grabbing}
.hud{position:absolute;pointer-events:none;font:10px/1.8 ui-monospace,monospace;letter-spacing:.07em;color:#71adbe}
.hud.top{top:14px;left:15px}
.hud.bottom{bottom:12px;left:15px}
.hud.corner{right:15px;top:15px;text-align:right}
.hud .highlight{color:var(--cyan)}
.viewport-tools{display:flex;gap:6px;position:absolute;bottom:14px;right:14px}
.viewport-tools button{padding:7px 9px;background:#091622e8;min-width:36px;font-size:12px}
.legend{display:flex;gap:12px;flex-wrap:wrap;border-top:1px solid var(--line);padding:11px 15px;font-size:11px;color:var(--muted);align-items:center}
.legend span{display:flex;align-items:center;gap:6px}
.line-key{width:22px;border-top:1px solid #63dcec}
.line-key.sim{border-top:2px dashed #e2b875}
.detail-title{font-size:19px;line-height:1.25;margin:9px 0 12px;overflow-wrap:anywhere}
.meta{display:grid;grid-template-columns:70px minmax(0,1fr);gap:8px;font-size:12px;border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:11px 0;margin:13px 0}
.meta dt{color:var(--muted)}
.meta dd{margin:0;overflow-wrap:anywhere}
.memory-content{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;line-height:1.7;max-height:230px;overflow:auto;color:#d8e5ee}
.tags{display:flex;gap:5px;flex-wrap:wrap;margin-top:12px}
.tag{letter-spacing:0;border:1px solid #264756;background:#102633;color:#9ad5e4;border-radius:5px;padding:3px 6px;font-size:10px}
.node-list{display:grid;gap:6px;max-height:215px;overflow:auto}
.node-row{display:flex;align-items:center;gap:8px;text-align:left;width:100%;padding:8px;font-size:12px;background:#0c1823;min-width:0}
.node-row span.title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.node-row[aria-current=true]{border-color:#5ac8dc;background:#102d38}
.node-row .id{color:var(--muted);font:10px ui-monospace,monospace}
.timeline{display:grid;gap:0;max-height:250px;overflow:auto}
.event{padding:9px 0 9px 13px;border-left:1px solid #2f4c60;margin-left:4px;position:relative}
.event:before{content:"";width:7px;height:7px;border-radius:50%;background:#649fb7;position:absolute;left:-4px;top:14px}
.event p{font-size:12px;overflow-wrap:anywhere}
.event time{font:10px ui-monospace,monospace;color:#91a5b7}
.history-head{display:flex;align-items:center;justify-content:space-between}
.history-mode{font-size:11px;padding:5px 7px}
.history-btn{border:0;background:none;text-align:left;padding:0;width:100%}
.history-btn:hover{color:var(--cyan);background:none}
.empty{color:var(--muted);padding:16px 0;font-size:12px}
.sim-result{font-size:12px;color:#c9ae80;margin:10px 0;overflow-wrap:anywhere}
.footer{display:flex;justify-content:space-between;gap:10px;color:var(--muted);font-size:11px;margin-top:16px;flex-wrap:wrap}
.modal{position:fixed;inset:0;z-index:60;background:#02070ccc;color:var(--text);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;display:none;align-items:center;justify-content:center;padding:16px}
.modal.open{display:flex}
.dialog{width:min(600px,100%);max-height:90vh;overflow:auto;background:#0b1722;border:1px solid #3a647a;border-radius:14px;box-shadow:0 0 50px #06101a;padding:20px}
.dialog-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:15px}
.dialog textarea{width:100%;min-height:180px;resize:vertical;font:12px/1.6 ui-monospace,monospace}
.feedback{min-height:20px;font-size:12px;color:var(--green);margin:9px 0;white-space:pre-wrap}
.feedback.error{color:#f1a895}
.sr-only{position:absolute;clip:rect(0,0,0,0);width:1px;height:1px;overflow:hidden}
.center-col{display:grid;gap:12px}
.source-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:7px}
.source-header button{padding:3px 7px;font-size:10px}
.data-badge{font:10px ui-monospace,monospace;color:var(--gold);border:1px solid #6c5634;border-radius:4px;padding:3px 5px;display:inline-block}
.data-badge.import{color:var(--cyan);border-color:#386778}
.intro-text{font-size:12px;color:var(--muted);margin-bottom:10px}
.section-title{margin-top:14px;margin-bottom:8px}
.selection-hint{font-size:11px;color:#99b2c4;margin-top:9px}
.no-network{color:#7ac8aa}
.modal .buttons{margin-top:10px}
.footer a{color:var(--cyan)}
@container ghost (max-width:1150px){.layout{grid-template-columns:220px minmax(0,1fr) 260px}
.shell{padding:15px}
.panel-body,.panel-head{padding:12px}
.viewport{height:460px}}
@container ghost (max-width:950px){.layout{grid-template-columns:210px minmax(0,1fr)}
.right{grid-column:1/-1;grid-template-columns:1fr 1fr}
.viewport{height:440px}}
@container ghost (max-width:650px){.shell{padding:11px}
.header{align-items:flex-start;margin-bottom:12px}
.logo{width:40px;height:40px}
.logo svg{width:30px;height:30px}
h1{font-size:19px}
.eyebrow{font-size:9px}
.status{font-size:9px;padding:6px 7px;max-width:110px;text-align:center}
.notice{font-size:11px}
.stats{grid-template-columns:1fr 1fr;gap:7px}
.stat{padding:9px 12px}
.stat-val{font-size:22px}
.layout{display:flex;flex-direction:column;gap:10px}
.layout>*{width:100%}
.center-col{order:0}
.left{order:1}
.right{order:2;display:grid;grid-template-columns:1fr}
.viewport{height:360px}
.brain-head{padding:12px}
.brain-head h2{font-size:16px}
.hud{font-size:9px}
.hud.bottom{bottom:52px}
.viewport-tools{bottom:10px;right:10px}
.legend{gap:9px;font-size:10px}
.source-list{grid-template-columns:1fr 1fr}
.node-list{max-height:230px}
.footer{margin-top:12px}
.header .brand{gap:8px}
.brain-head p{max-width:230px}}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}`;

/** Adapter bar of the agent and plugin surfaces. It is not part of the original Lab. */
export const WORKSPACE_CSS = `.workspace-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 24px;border-bottom:1px solid var(--line);background:#060b12;font-family:Inter,ui-sans-serif,system-ui,sans-serif}
.workspace-bar .modes{display:flex;flex-wrap:wrap;gap:6px}
.workspace-bar button{font-family:inherit;font-size:12px;padding:8px 12px}
.workspace-bar button[aria-pressed=true]{border-color:var(--cyan);background:#102d38}
.workspace-bar .state{margin-left:auto;border:1px solid var(--line);border-radius:7px;padding:7px 11px;font:700 11px ui-monospace,monospace;color:var(--muted)}
.workspace-bar .state[data-state=ready]{color:var(--green);border-color:#2f6b52}
.workspace-bar .state[data-state=offline],.workspace-bar .state[data-state=blocked]{color:#f1a895;border-color:#87513e}`;
