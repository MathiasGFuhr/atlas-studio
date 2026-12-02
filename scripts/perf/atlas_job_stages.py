import sqlite3,json,sys,statistics as st
from datetime import datetime
c=sqlite3.connect('file:db/atlas-studio.db?mode=ro',uri=True)
P=lambda s: datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()
rows=c.execute("select job_id,run_id,tool_name,status,error_code,checkpoints_json,created_at,updated_at,target_ref_id,scene_number from ai_studio_async_jobs").fetchall()
agg={}
def add(k,v):
  if v is not None and v>=0: agg.setdefault(k,[]).append(v)
busy=[]
for jid,run,tool,status,err,cj,ca,ua,ref,sc in rows:
  cps=json.loads(cj or '[]'); t={}
  for p in cps: t.setdefault(p['step'],[]).append(P(p['atIso']))
  f=lambda k: t[k][0] if k in t else None
  l=lambda k: t[k][-1] if k in t else None
  j0=f('job_created'); gen=f('generating_in_flow'); q=f('provider_stage:queued'); r=f('provider_stage:running'); c1=f('completed_in_flow'); c2=l('completed_in_flow'); dl=f('downloading_and_verifying'); sv=f('saved_in_atlas')
  end=P(ua)
  if gen and j0: busy.append((gen, (sv or end), run, status, err))
  if status!='completed': 
    if j0: add(f'FAILED_total[{err}]', end-j0)
    continue
  if j0 and gen: add('1 pre-submit (cria->envio)', gen-j0)
  if gen and r: add('2 fila do provedor (envio->running)', r-gen)
  if r and c1: add('3 geracao efetiva (running->concluido)', c1-r)
  if gen and c1 and not r: add('2+3 envio->concluido (sem stage)', c1-gen)
  if c1 and c2: add('4 deteccao de conclusao (1o->ultimo completed)', c2-c1)
  if dl and sv: add('5 download+validacao+persist', sv-dl)
  if j0: add('TOTAL job', end-j0)
for k in sorted(agg):
  v=agg[k]; print(f'{k:55s} n={len(v):3d} soma={sum(v)/60:7.1f}min med={st.median(v):6.1f}s p90={sorted(v)[int(len(v)*.9)-1 if len(v)>1 else 0]:6.1f}s max={max(v):6.1f}s')
# FlowPilot utilization: union of busy intervals (all runs) vs window
busy.sort()
t0=min(b[0] for b in busy); t1=max(b[1] for b in busy)
u=0;cur=None
for a,b,*_ in busy:
  if cur is None or a>cur[1]:
    if cur: u+=cur[1]-cur[0]
    cur=[a,b]
  else: cur[1]=max(cur[1],b)
u+=cur[1]-cur[0]
print(f'janela {(t1-t0)/60:.1f} min; FlowPilot ocupado (uniao) {u/60:.1f} min = {100*u/(t1-t0):.0f}%; ocioso {(t1-t0-u)/60:.1f} min')
# overlap check: max concurrency
ev=sorted([(a,1) for a,b,*_ in busy]+[(b,-1) for a,b,*_ in busy]); m=0;x=0
for _,d in ev: x+=d; m=max(m,x)
print('concorrencia maxima observada', m)
