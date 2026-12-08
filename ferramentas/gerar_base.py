import openpyxl, re, json, sys, collections as C
src, out = sys.argv[1], sys.argv[2]
wb=openpyxl.load_workbook(src,read_only=True,data_only=True); ws=wb['Tabela_Tarefas1'] if 'Tabela_Tarefas1' in wb.sheetnames else wb.worksheets[0]
rows=list(ws.iter_rows(values_only=True)); H=[str(h or '').strip() for h in rows[0]]
col=lambda *ns: next((i for i,h in enumerate(H) for n in ns if h.upper()==n), None)
iO=next((i for i,h in enumerate(H) if 'ORDEM' in h.upper()), None)
I=dict(mod=col('MODALIDADE'),rec=col('NOMES_DOS_RECURSOS'),area=col('ÁREA','AREA'),sub=col('SUB_ÁREA','SUB_AREA'),desc=col('DESCRIÇÃO_SERVIÇO','DESCRICAO_SERVICO'),loc=col('LOCAL_INSTALAÇÃO'),op=col('NOME'),trab=col('TRABALHO'))
def hrs(s):
    m=re.match(r'\s*([\d.,]+)',str(s or '')); return float(m.group(1).replace(',','.')) if m else 0
G={}
for r in rows[1:]:
    g_=lambda k:(str(r[I[k]]).strip() if I[k] is not None and r[I[k]] is not None else '')
    rec=g_('rec'); mod=g_('mod')
    if not rec or rec.lower().startswith('cancelad') or mod.startswith('0.'): continue
    ordem=re.sub(r'\D','',str(r[iO] or '')) if iO is not None else ''
    for part in rec.split(';'):
        m=re.match(r'(.+?)\[(\d+)\]$',part.strip()); nome,q=(m.group(1).strip(),int(m.group(2))) if m else (part.strip(),1)
        md=mod or re.split(r'[\[]',nome)[0]
        k=(md,nome,g_('area') or '(sem área)',g_('sub') or '(sem sub-área)',g_('desc'),g_('loc'),ordem)
        g=G.setdefault(k,{'q':q,'n':0,'h':0}); g['q']=max(g['q'],q); g['n']+=1; g['h']+=hrs(r[I['trab']] if I['trab'] is not None else 0)
D={}; L=lambda s: D.setdefault(s,len(D))
lin=[[L(k[0]),L(k[1]),L(k[2]),L(k[3]),k[4],k[5],k[6],g['q'],g['n'],round(g['h'],2)] for k,g in sorted(G.items())]
json.dump({'v':1,'d':list(D),'s':lin}, open(out,'w',encoding='utf-8'), ensure_ascii=False, separators=(',',':'))
print('serviços',len(lin),'com ordem',sum(1 for x in lin if x[6]),'coluna ordem', H[iO] if iO is not None else None)
