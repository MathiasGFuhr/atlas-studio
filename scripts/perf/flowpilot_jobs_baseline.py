import json,glob,os,sys,statistics as st
from datetime import datetime
P=lambda s: datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()
D=os.path.join(os.environ['LOCALAPPDATA'],'flowpilot','jobs')
since=P(sys.argv[1]); J=[]
for f in glob.glob(D+'/*.json'):
  try: j=json.load(open(f,encoding='utf-8'))
  except Exception: continue
  if P(j['createdAt'])<since: continue
  J.append(j)
J.sort(key=lambda j:j['createdAt'])
print('jobs',len(J))
g={}
for j in J:
  r=j['request']; k=(r['type'],r.get('model'),j['status'])
  q=(P(j['startedAt'])-P(j['createdAt'])) if j.get('startedAt') else None
  run=(P(j['finishedAt'])-P(j['startedAt'])) if j.get('startedAt') and j.get('finishedAt') else None
  g.setdefault(k,{'q':[],'run':[],'cr':0,'n':0}); x=g[k]; x['n']+=1; x['cr']+=j.get('credits') or 0
  if q is not None: x['q'].append(q)
  if run is not None: x['run'].append(run)
for k,x in sorted(g.items(),key=lambda kv:-kv[1]['n']):
  m=lambda v: f"med {st.median(v):5.0f}s soma {sum(v)/60:5.0f}m" if v else '-'
  print(k, 'n',x['n'],'| fila interna FlowPilot:',m(x['q']),'| pagina ocupada:',m(x['run']),'| creditos registrados',x['cr'])
st0=[j for j in J if j.get('startedAt') and j.get('finishedAt')]
t0=P(J[0]['createdAt']); t1=max(P(j['finishedAt']) for j in st0)
busy=sum(P(j['finishedAt'])-P(j['startedAt']) for j in st0)
print(f'janela {(t1-t0)/60:.0f} min; pagina do FlowPilot ocupada {busy/60:.0f} min ({100*busy/(t1-t0):.0f}%)')
# concurrency at FlowPilot page (should be 1)
# balance timeline
b=[(j['finishedAt'][11:19],j.get('balance'),j.get('credits'),j['request'].get('model'),j['status']) for j in J if j.get('balance') is not None]
print('saldo inicio/fim', b[0], b[-1])
drops=[]
for (t,bal,cr,m,s),(t2,bal2,cr2,m2,s2) in zip(b,b[1:]):
  if bal2<bal: drops.append((t2,bal-bal2,m2))
print('quedas de saldo', len(drops), 'total', sum(d[1] for d in drops)); print(drops[:40])
