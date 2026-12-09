/**
 * Apontamento Interno — servidor (Google Apps Script)
 * (projeto próprio, separado dos apontamentos de terceiros)
 *
 * O que faz:
 *  - Recebe o apontamento do formulário, envia por e-mail com a planilha anexa,
 *    guarda o .xlsx no Google Drive e grava cada linha na planilha BASE (histórico).
 *  - Guarda o cadastro central de empresas e funcionários (só o administrador altera, com a senha mestre).
 *  - Não envia duas vezes o mesmo envio (o formulário pode tentar de novo quando volta a internet).
 *
 * IMPORTANTE: troque as senhas em USUARIOS SOMENTE aqui no Apps Script.
 * Não coloque senha no GitHub (lá o código é público): no repositório fica 'TROQUE_AQUI'.
 */

const DESTINO = 'pcm@linsagro.com.br';       // para onde vão os e-mails do fluxo antigo (analista)
// Para onde vai o e-mail do "Lançar o dia" (campo). Troque SOMENTE aqui no Apps Script (o GitHub é público).
// Vários e-mails: separe por vírgula. O e-mail sai da conta Google que implantou o script.
const DESTINO_CAMPO = 'TROQUE_AQUI';
const CHAVE = 'apont-interno-2026';           // igual à do formulário
// Usuários do formulário. nivel 'analista' acessa a Área do administrador; 'campo' só faz apontamento.
// Usuário com senha 'TROQUE_AQUI' não consegue entrar. Trocar a senha derruba as sessões abertas daquele usuário.
const USUARIOS = {
  'GS56311': { senha: 'TROQUE_AQUI', nivel: 'analista' },
  'teste':   { senha: 'TROQUE_AQUI', nivel: 'campo' },
};
const SESSAO_DIAS = 30;                          // depois disso o aparelho pede login de novo
const PASTA = 'Apontamento Interno';               // pasta no seu Google Drive

// E-mails a mais SÓ para uma empresa (vão em cópia, além do DESTINO).
// Use o nome da empresa exatamente como está no cadastro. Vários e-mails: separe por vírgula.
const EMAILS_EXTRAS = {
  // 'Montec': 'fiscal@exemplo.com.br',
  // 'Jato Dois Irmãos': 'pessoa1@exemplo.com.br, pessoa2@exemplo.com.br',
};

const ABAS = {
  REGISTRO: ['RECEBIDO EM', 'ID ENVIO', 'EMPRESA', 'DATA', 'ENVIO Nº', 'SITUAÇÃO', 'MOTIVO DO REENVIO', 'ENCARREGADO', 'PESSOAS', 'ARQUIVO', 'ANEXOS', 'USUÁRIO'],
  // BASE: formato de lançamento na IW44 (uma linha por pessoa × ordem). OPERAÇÃO fica amarela e vazia por enquanto.
  BASE: ['DATA', 'ORDEM', 'OPERAÇÃO', 'CT', 'MATRÍCULA', 'COLABORADOR', 'INÍCIO', 'FIM', 'HORAS', 'UNIDADE', 'PERÍODO', '% CONCLUSÃO', 'OBSERVAÇÃO', 'APONTADOR', 'ID EQUIPE', 'ATUALIZADO EM'],
  // fluxo antigo do analista (5 telas)
  'BASE ANALISTA': ['ID ENVIO', 'RECEBIDO EM', 'ENVIO Nº', 'SITUAÇÃO', 'EMPRESA', 'DATA', 'MATRÍCULA', 'COLABORADOR', 'ENTRADA', 'SAÍDA ALMOÇO',
         'VOLTA ALMOÇO', 'SAÍDA', 'TOTAL', 'ORDEM', 'ÁREA', 'SUB-ÁREA', 'DESCRIÇÃO SERVIÇOS', 'STATUS DA ORDEM', 'OBSERVAÇÃO',
         'ENCARREGADO', 'MOTIVO DO REENVIO', 'EQUIPE', 'INÍCIO ESPERA LT', 'FIM ESPERA LT', 'TEMPO ESPERA LT',
         'MODALIDADE', 'RECURSO', 'LOCAL DE INSTALAÇÃO', 'FORA DA BASE'],
  SETORES: ['SETOR', 'E-MAILS (CÓPIA)'],
  EMAILS_EMPRESAS: ['EMPRESA', 'E-MAILS (CÓPIA)'],
  RASCUNHOS: ['EMPRESA', 'DATA', 'APARELHO', 'ID DO APARELHO', 'ATUALIZADO', 'TELA', 'ARQUIVO'],
  EMPRESAS: ['EMPRESA', 'LINK (#)'],
  FUNCIONARIOS: ['CT', 'CT breve', 'COLABORADOR', 'MATRÍCULA', 'ORIGEM'],
  EQUIPES: ['ID', 'USUÁRIO', 'DIA', 'PERÍODO', 'CLIMA', 'CONDIÇÃO', 'REGISTRADO EM', 'ATUALIZADO EM', 'EXCLUÍDO'],
  LANCAMENTOS: ['LANÇADO EM', 'USUÁRIO', 'DIA', 'EQUIPES', 'ENVIO Nº', 'ENVIADO PARA'],
  // lançamentos do campo (uma linha por ordem). A aba ORDENS é a sua lista de ordens (Ordem, Descrição, Área, Sub-área): só leitura.
  'ORDENS APONTADAS': ['ID EQUIPE', 'USUÁRIO', 'DIA', 'Nº', 'CT', 'ORDEM', 'PERÍODO', 'PESSOAS', 'QTD PESSOAS', 'OBSERVAÇÃO', 'ATUALIZADO EM', 'INÍCIO', 'FIM', 'HORAS', '% CONCLUSÃO', 'CT PESSOAS', 'DESCRIÇÃO', 'ÁREA', 'SUB-ÁREA', 'NA LISTA']
};

/* ---------------- entradas ---------------- */

function doGet(e) {
  const acao = e && e.parameter && e.parameter.acao;
  if (acao === 'cadastro') {
    if (e.parameter.chave !== CHAVE) return resp({ ok: false, erro: 'chave inválida' });
    if (!lerToken_(e.parameter.token)) return resp({ ok: false, erro: 'sessão expirada' });
    return resp(Object.assign({ ok: true, ordens: lerOrdensLista_() }, lerCadastro_()));
  }
  return resp({ ok: true, status: 'Apontamento Interno no ar' });
}

function doPost(e) {
  let p;
  try { p = JSON.parse(e.postData.contents); } catch (err) { return resp({ ok: false, erro: 'pedido inválido' }); }
  if (p.chave !== CHAVE) return resp({ ok: false, erro: 'chave inválida' });

  if (p.acao === 'entrar') return resp(entrar_(p.usuario, p.senha));

  // daqui para baixo tudo exige sessão (login feito no formulário)
  const s = lerToken_(p.token);
  if (!s) return resp({ ok: false, erro: 'sessão expirada' });
  const soAnalista = () => resp({ ok: false, erro: 'só o analista pode fazer isso' });

  // rascunho do dia: para continuar o preenchimento em outro aparelho (sem as fotos)
  // campo: cada equipe salva no aparelho é copiada para a aba EQUIPES (histórico de cada usuário)
  if (p.acao === 'equipeSalvar') return comTrava_(() => equipeSalvar_(p.item || {}, s));
  if (p.acao === 'equipeExcluir') return comTrava_(() => equipeExcluir_(p.id, s));
  if (p.acao === 'equipesDia') return resp({ ok: true, itens: equipesDia_(p.dia, s), lancado: ultimoLancamento_(p.dia, s) });
  if (p.acao === 'lancarDia') return comTrava_(() => lancarDia_(p, s));

  if (p.acao === 'rascunho') return comTrava_(() => salvarRascunho_(p));
  if (p.acao === 'buscarRascunho') return resp({ ok: true, rascunho: buscarRascunho_(p.empresa, p.data) });
  if (p.acao === 'apagarRascunho') return comTrava_(() => { apagarRascunho_(p.empresa, p.data); return { ok: true }; });

  if (p.acao === 'setores') {
    if (s.nivel !== 'analista') return soAnalista();
    return resp({ ok: true, setores: lerSetores_(), empresas: lerMapa_('EMAILS_EMPRESAS') });
  }
  if (p.acao === 'salvarSetores') {
    if (s.nivel !== 'analista') return soAnalista();
    return comTrava_(() => { salvarSetores_(p.setores || {}); return { ok: true }; });
  }
  if (p.acao === 'salvarEmailsEmpresas') {
    if (s.nivel !== 'analista') return soAnalista();
    return comTrava_(() => { salvarMapa_('EMAILS_EMPRESAS', p.empresas || {}); return { ok: true }; });
  }
  if (p.acao === 'relatorio') {
    if (s.nivel !== 'analista') return soAnalista();
    return resp({ ok: true, linhas: relatorio_(p.empresa, p.de, p.ate) });
  }

  if (p.acao === 'salvarCadastro') {
    if (s.nivel !== 'analista') return soAnalista();
    return comTrava_(() => { salvarCadastro_(p.cadastro); return { ok: true }; });
  }

  return comTrava_(() => receberEnvio_(p, s));
}

/* ---------------- envio do apontamento ---------------- */

function receberEnvio_(p, s) {
  if (!p.id || !p.arquivo || !p.nomeArquivo) return { ok: false, erro: 'envio incompleto' };
  const ss = planilha_();
  const reg = ss.getSheetByName('REGISTRO');

  // já recebido? (o formulário reenviou depois de cair a internet) → não manda de novo
  const ids = reg.getLastRow() > 1 ? reg.getRange(2, 2, reg.getLastRow() - 1, 1).getValues().map(r => r[0]) : [];
  if (ids.indexOf(p.id) >= 0) return { ok: true, repetido: true };

  const xlsx = Utilities.newBlob(Utilities.base64Decode(p.arquivo),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', p.nomeArquivo);

  const extras = (p.anexos || []).map(a => Utilities.newBlob(Utilities.base64Decode(a.b64), a.tipo || 'application/octet-stream', a.nome || 'anexo'));

  MailApp.sendEmail({
    to: DESTINO,
    cc: copias_(p),
    subject: p.assunto || ('APONTAMENTO INTERNO | ' + p.empresa + ' | ' + p.data),
    body: p.corpo || '',
    attachments: [xlsx].concat(extras),
    name: 'Apontamento Interno'
  });

  const arquivo = pasta_().createFile(xlsx);
  let linksAnexos = '';
  if (extras.length) {
    const sub = subpasta_(pasta_(), 'Anexos');
    linksAnexos = extras.map(b => { b.setName(p.empresa + ' ' + String(p.data).replace(/\//g, '-') + ' - ' + b.getName()); return sub.createFile(b).getUrl(); }).join('\n');
  }
  const agora = new Date();

  // envios anteriores da mesma empresa + data passam a "SUBSTITUÍDO"
  marcarSubstituidos_(reg, 3, 4, 6, p.empresa, p.data);
  const base = ss.getSheetByName('BASE ANALISTA');
  marcarSubstituidos_(base, 5, 6, 4, p.empresa, p.data);

  reg.appendRow([agora, p.id, p.empresa, "'" + p.data, p.envio || 1, 'VÁLIDO', p.motivo || '', p.encarregado || '', p.pessoas || '', arquivo.getUrl(), linksAnexos, s.usuario]);

  const linhas = (p.linhas || []).map(l => [p.id, agora, p.envio || 1, 'VÁLIDO', p.empresa, "'" + p.data, l.mat ? "'" + l.mat : '', l.nome,
    l.entrada, l.saidaAlm || '', l.voltaAlm || '', l.saida, l.total, l.ordem, l.setor || '', l.solicitante || '', l.desc || '',
    l.status || '', l.obs || '', p.encarregado || '', p.motivo || '', l.equipe || '', l.ltIni || '', l.ltFim || '', l.ltTempo || '',
    l.modalidade || '', l.recurso || '', l.local || '', l.fora || '']);
  if (linhas.length) base.getRange(base.getLastRow() + 1, 1, linhas.length, linhas[0].length).setValues(linhas);

  // o dia foi enviado: o rascunho não serve mais
  const m = String(p.data || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) apagarRascunho_(p.empresa, m[3] + '-' + m[2] + '-' + m[1]);

  return { ok: true };
}

function marcarSubstituidos_(aba, colEmp, colData, colSit, empresa, data) {
  const n = aba.getLastRow() - 1;
  if (n < 1) return;
  const vals = aba.getRange(2, 1, n, aba.getLastColumn()).getDisplayValues();
  vals.forEach((r, i) => {
    if (r[colEmp - 1] === empresa && r[colData - 1] === data && r[colSit - 1] === 'VÁLIDO') {
      aba.getRange(i + 2, colSit).setValue('SUBSTITUÍDO');
    }
  });
}

/* ---------------- cadastro central ---------------- */

// A aba FUNCIONARIOS é lida pelo NOME das colunas (CT, CT breve, COLABORADOR, MATRÍCULA, ORIGEM), em qualquer ordem.
// Planilha antiga (CT/EMPRESA, COLABORADOR, MATRÍCULA) também funciona.
const norm_ = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
function colunasFunc_(aba) {
  const h = aba.getRange(1, 1, 1, Math.max(1, aba.getLastColumn())).getDisplayValues()[0].map(norm_), f = n => h.indexOf(norm_(n));
  const c = { ct: f('CT'), ctb: f('CT breve'), nome: f('COLABORADOR'), mat: f('MATRÍCULA'), origem: f('ORIGEM'), largura: h.length };
  if (c.nome < 0) { c.ct = 0; c.nome = 1; c.mat = 2; c.ctb = -1; c.origem = -1; c.largura = Math.max(3, c.largura); }
  if (c.ct < 0) c.ct = 0;
  return c;
}

function lerCadastro_() {
  const ss = planilha_();
  const emp = ss.getSheetByName('EMPRESAS'), fun = ss.getSheetByName('FUNCIONARIOS');
  const empresas = emp.getLastRow() > 1
    ? emp.getRange(2, 1, emp.getLastRow() - 1, 2).getDisplayValues().filter(r => r[0]).map(r => ({ nome: r[0], slug: r[1] }))
    : [];
  const funcionarios = {};
  empresas.forEach(e => funcionarios[e.nome] = []);
  if (fun.getLastRow() > 1) {
    const c = colunasFunc_(fun), g = (r, i) => i >= 0 ? String(r[i] || '').trim() : '';
    fun.getRange(2, 1, fun.getLastRow() - 1, c.largura).getDisplayValues().forEach(r => {
      const ct = g(r, c.ct), nome = g(r, c.nome);
      if (ct && nome) (funcionarios[ct] = funcionarios[ct] || []).push({ nome: nome, mat: g(r, c.mat), ctb: g(r, c.ctb), origem: g(r, c.origem) });
    });
  }
  return { empresas: empresas, funcionarios: funcionarios };
}

// grava respeitando as colunas que a aba já tem (CT breve e ORIGEM não se perdem quando o analista cadastra alguém)
function salvarCadastro_(c) {
  const ss = planilha_();
  const emp = ss.getSheetByName('EMPRESAS'), fun = ss.getSheetByName('FUNCIONARIOS');
  [emp, fun].forEach(a => { if (a.getLastRow() > 1) a.getRange(2, 1, a.getLastRow() - 1, a.getLastColumn()).clearContent(); });
  const e = (c.empresas || []).map(x => [x.nome, x.slug || '']);
  if (e.length) emp.getRange(2, 1, e.length, 2).setValues(e);
  const k = colunasFunc_(fun), f = [];
  Object.keys(c.funcionarios || {}).forEach(n => (c.funcionarios[n] || []).forEach(x => {
    const r = new Array(k.largura).fill(''), put = (i, v) => { if (i >= 0) r[i] = v; };
    put(k.ct, n); put(k.ctb, x.ctb || ''); put(k.nome, x.nome); put(k.mat, x.mat || ''); put(k.origem, x.origem || '');
    f.push(r);
  }));
  if (f.length) {
    fun.getRange(2, k.mat + 1, f.length, 1).setNumberFormat('@'); // matrícula como texto
    fun.getRange(2, 1, f.length, k.largura).setValues(f);
  }
}

/* ---------------- apoio ---------------- */

/* ---------------- e-mails em cópia: por empresa (código) + por setor (área do administrador) ---------------- */

function copias_(p) {
  const lista = extrasDe_(p.empresa).split(',');
  const porSetor = lerSetores_();
  const setores = {};
  (p.linhas || []).forEach(l => { if (l.setor) setores[String(l.setor).trim().toLowerCase()] = true; });
  Object.keys(porSetor).forEach(s => { if (setores[s.trim().toLowerCase()]) lista.push.apply(lista, String(porSetor[s]).split(/[,;\s]+/)); });
  const vistos = {};
  return lista.map(e => e.trim()).filter(e => /@/.test(e) && !vistos[e.toLowerCase()] && (vistos[e.toLowerCase()] = true)).join(',');
}

// abas de duas colunas (nome → e-mails)
function lerMapa_(nomeAba) {
  const aba = planilha_().getSheetByName(nomeAba), out = {};
  if (aba && aba.getLastRow() > 1) aba.getRange(2, 1, aba.getLastRow() - 1, 2).getDisplayValues().forEach(r => { if (r[0]) out[r[0]] = r[1]; });
  return out;
}
function salvarMapa_(nomeAba, m) {
  const aba = planilha_().getSheetByName(nomeAba);
  if (aba.getLastRow() > 1) aba.getRange(2, 1, aba.getLastRow() - 1, 2).clearContent();
  const linhas = Object.keys(m).filter(s => String(m[s] || '').trim()).map(s => [s, String(m[s]).trim()]);
  if (linhas.length) aba.getRange(2, 1, linhas.length, 2).setValues(linhas);
}

function lerSetores_() {
  const aba = planilha_().getSheetByName('SETORES'), out = {};
  if (aba.getLastRow() > 1) aba.getRange(2, 1, aba.getLastRow() - 1, 2).getDisplayValues().forEach(r => { if (r[0]) out[r[0]] = r[1]; });
  return out;
}

function salvarSetores_(m) {
  const aba = planilha_().getSheetByName('SETORES');
  if (aba.getLastRow() > 1) aba.getRange(2, 1, aba.getLastRow() - 1, 2).clearContent();
  const linhas = Object.keys(m).filter(s => String(m[s] || '').trim()).map(s => [s, String(m[s]).trim()]);
  if (linhas.length) aba.getRange(2, 1, linhas.length, 2).setValues(linhas);
}

/* ---------------- rascunhos (continuar em outro aparelho) ---------------- */

function linhaRascunho_(aba, empresa, data) {
  if (aba.getLastRow() < 2) return 0;
  const v = aba.getRange(2, 1, aba.getLastRow() - 1, 2).getDisplayValues();
  for (let i = 0; i < v.length; i++) if (v[i][0] === empresa && v[i][1] === data) return i + 2;
  return 0;
}

function salvarRascunho_(p) {
  if (!p.empresa || !/^\d{4}-\d{2}-\d{2}$/.test(p.data || '') || !p.conteudo) return { ok: false, erro: 'rascunho incompleto' };
  const aba = planilha_().getSheetByName('RASCUNHOS'), n = linhaRascunho_(aba, p.empresa, p.data);
  if (n) {
    const r = aba.getRange(n, 1, 1, 7).getDisplayValues()[0];
    // outro aparelho salvou depois da última versão que este aparelho conhece: avisa em vez de sobrescrever
    if (!p.forcar && r[3] !== p.aparelho && r[4] > String(p.base || '')) {
      return { ok: false, conflito: true, rascunho: { aparelhoNome: r[2], aparelho: r[3], atualizado: r[4], passo: r[5], conteudo: lerArquivo_(r[6]) } };
    }
  }
  const agora = new Date().toISOString();
  const pasta = subpasta_(pasta_(), 'Rascunhos'), nome = p.empresa + ' ' + p.data + '.json';
  let id = n ? aba.getRange(n, 7).getDisplayValue() : '';
  let arq = null;
  if (id) { try { arq = DriveApp.getFileById(id); arq.setContent(p.conteudo); } catch (e) { arq = null; } }
  if (!arq) arq = pasta.createFile(nome, p.conteudo, 'application/json');
  const linha = [p.empresa, "'" + p.data, p.aparelhoNome || '', p.aparelho || '', "'" + agora, p.passo || '', arq.getId()];
  if (n) aba.getRange(n, 1, 1, 7).setValues([linha]); else aba.appendRow(linha);
  return { ok: true, atualizado: agora };
}

function buscarRascunho_(empresa, data) {
  const aba = planilha_().getSheetByName('RASCUNHOS'), n = linhaRascunho_(aba, empresa, data);
  if (!n) return null;
  const r = aba.getRange(n, 1, 1, 7).getDisplayValues()[0];
  const conteudo = lerArquivo_(r[6]);
  return conteudo ? { aparelhoNome: r[2], aparelho: r[3], atualizado: r[4], passo: r[5], conteudo: conteudo } : null;
}

function apagarRascunho_(empresa, data) {
  const aba = planilha_().getSheetByName('RASCUNHOS'), n = linhaRascunho_(aba, empresa, data);
  if (!n) return;
  const id = aba.getRange(n, 7).getDisplayValue();
  try { if (id) DriveApp.getFileById(id).setTrashed(true); } catch (e) {}
  aba.deleteRow(n);
}

function lerArquivo_(id) { try { return id ? DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8') : ''; } catch (e) { return ''; } }

/* ---------------- planilha do período (área do administrador) ---------------- */

function relatorio_(empresa, de, ate) {
  const iso = s => { const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; };
  const a = iso(de), b = iso(ate), base = planilha_().getSheetByName('BASE ANALISTA');
  if (base.getLastRow() < 2) return [];
  const n = ABAS['BASE ANALISTA'].length;
  return base.getRange(2, 1, base.getLastRow() - 1, n).getDisplayValues()
    .filter(r => r[3] === 'VÁLIDO' && r[4] === empresa && iso(r[5]) >= a && iso(r[5]) <= b)
    .map(r => ({ envio: r[2], data: r[5], mat: r[6], nome: r[7], entrada: r[8], saidaAlm: r[9], voltaAlm: r[10], saida: r[11], total: r[12],
      ordem: r[13], setor: r[14], solicitante: r[15], desc: r[16], status: r[17], obs: r[18], encarregado: r[19],
      equipe: r[21], ltIni: r[22], ltFim: r[23], ltTempo: r[24], modalidade: r[25], recurso: r[26], local: r[27], fora: r[28] }));
}

// e-mails em cópia da empresa: os da Área do administrador (aba EMAILS_EMPRESAS) + os fixos em EMAILS_EXTRAS
function extrasDe_(empresa) {
  const alvo = String(empresa || '').trim().toLowerCase(), lista = [];
  [EMAILS_EXTRAS, lerMapa_('EMAILS_EMPRESAS')].forEach(m => Object.keys(m).forEach(n => {
    if (n.trim().toLowerCase() === alvo) lista.push.apply(lista, String(m[n]).split(/[,;\s]+/));
  }));
  return lista.filter(e => /@/.test(e)).join(',');
}

/* ---------------- campo: histórico das equipes (aba EQUIPES) ---------------- */

function linhaEquipe_(aba, id) {
  if (aba.getLastRow() < 2) return 0;
  const ids = aba.getRange(2, 1, aba.getLastRow() - 1, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === id) return i + 2;
  return 0;
}

function equipeSalvar_(it, s) {
  if (!/^eq-[a-z0-9]+$/.test(String(it.id || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(it.dia || ''))) return { ok: false, erro: 'equipe inválida' };
  const aba = planilha_().getSheetByName('EQUIPES'), n = linhaEquipe_(aba, it.id);
  if (n && aba.getRange(n, 2).getDisplayValue() !== s.usuario) return { ok: false, erro: 'equipe de outro usuário' };
  const erroOrd = validarOrdens_(it.ordens);
  if (erroOrd) return { ok: false, erro: erroOrd };
  const agora = new Date().toISOString();
  const linha = [it.id, s.usuario, "'" + it.dia, it.periodo || '', it.clima || '', it.cond || '', "'" + (it.criado || agora), "'" + agora, ''];
  if (n) aba.getRange(n, 1, 1, linha.length).setValues([linha]); else aba.appendRow(linha);
  gravarOrdens_(it.id, it.ordens || [], s, it.dia, agora);
  gravarBase_(it, s, agora);
  return { ok: true, atualizado: agora };
}

// excluir não apaga a linha: marca EXCLUÍDO = SIM (fica o rastro na planilha)
function equipeExcluir_(id, s) {
  const aba = planilha_().getSheetByName('EQUIPES'), n = linhaEquipe_(aba, String(id || ''));
  if (!n) return { ok: true };
  if (aba.getRange(n, 2).getDisplayValue() !== s.usuario) return { ok: false, erro: 'equipe de outro usuário' };
  aba.getRange(n, 8, 1, 2).setValues([["'" + new Date().toISOString(), 'SIM']]);
  apagarOrdens_(planilha_().getSheetByName('ORDENS APONTADAS'), String(id));
  apagarBase_(planilha_().getSheetByName('BASE'), String(id));
  return { ok: true };
}

/* ---------------- lista de ordens (aba ORDENS: Ordem, Descrição, Área, Sub-área) ---------------- */

let LISTA_ = null;
function lerOrdensLista_() {
  if (LISTA_) return LISTA_;
  LISTA_ = [];
  const aba = planilha_().getSheetByName('ORDENS');
  if (!aba || aba.getLastRow() < 2) return LISTA_;
  const h = aba.getRange(1, 1, 1, Math.max(1, aba.getLastColumn())).getDisplayValues()[0].map(norm_), c = n => h.indexOf(norm_(n));
  const co = c('Ordem'), cd = c('Descrição'), ca = c('Área'), cs = c('Sub-área');
  if (co < 0 || h[0] === 'ID EQUIPE') return LISTA_;
  const vistos = {};
  aba.getRange(2, 1, aba.getLastRow() - 1, h.length).getDisplayValues().forEach(r => {
    const ordem = String(r[co] || '').replace(/\D/g, '');
    if (!ordem || vistos[ordem]) return; vistos[ordem] = true;
    LISTA_.push({ ordem: ordem, desc: cd >= 0 ? String(r[cd] || '').trim() : '', area: ca >= 0 ? String(r[ca] || '').trim() : '', sub: cs >= 0 ? String(r[cs] || '').trim() : '' });
  });
  return LISTA_;
}
function mapaLista_() { const m = {}; lerOrdensLista_().forEach(x => m[x.ordem] = x); return m; }

/* ---------------- campo: ordens de cada equipe (aba ORDENS APONTADAS: uma linha por ordem) ---------------- */

const CTS_ = ['CAL', 'MEC', 'INS', 'AUT', 'ELE'];
const PERIODOS_ = ['Manhã', 'Tarde'];
const JANELA_ = { 'Manhã': ['07:00', '12:00'], 'Tarde': ['12:00', '18:00'] };
const min_ = s => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const dur_ = o => { const d = min_(o.fim) - min_(o.ini); return Math.floor(d / 60) + ':' + String(d % 60).padStart(2, '0'); };
const rotuloPessoa_ = p => p.mat ? p.nome + ' - ' + p.mat : p.nome;
const lerPessoas_ = (t, cts) => { const c = String(cts || '').split('\n');
  return String(t || '').split('\n').filter(Boolean).map((x, k) => { const i = x.lastIndexOf(' - '), p = i > 0 ? { nome: x.slice(0, i), mat: x.slice(i + 3) } : { nome: x, mat: '' }; p.ct = (c[k] || '').trim(); return p; }); };
const ctsDe_ = o => [...new Set((o.pessoas || []).map(p => p.ct).filter(Boolean))].join(', ') || o.ct || '';
const pct_ = o => (o.pct == null || o.pct === '') ? '' : Number(o.pct);

function validarOrdens_(ordens) {
  if (ordens == null) return '';
  if (!Array.isArray(ordens)) return 'ordens inválidas';
  const L = mapaLista_(), temLista = Object.keys(L).length > 0;
  for (let i = 0; i < ordens.length; i++) {
    const o = ordens[i] || {}, n = 'ordem ' + (i + 1);
    if (!/^\d{8}$/.test(String(o.ordem || ''))) return n + ': a ordem precisa ter 8 dígitos';
    if (temLista && !L[o.ordem] && String(o.obs || '').trim().length < 5) return n + ': a ordem ' + o.ordem + ' não está na lista de ordens: a observação é obrigatória';
    if (PERIODOS_.indexOf(o.periodo) < 0) return n + ': período inválido';
    const a = min_(o.ini), b = min_(o.fim), j = JANELA_[o.periodo];
    if (a == null || b == null) return n + ': início e fim são obrigatórios';
    if (a >= b) return n + ': o fim tem que ser depois do início';
    if (a < min_(j[0]) || b > min_(j[1])) return n + ': na ' + o.periodo.toLowerCase() + ' o horário vai de ' + j[0] + ' às ' + j[1];
    if (!Array.isArray(o.pessoas) || !o.pessoas.length) return n + ': sem pessoas';
    const semMat = o.pessoas.find(p => p.manual && (!String(p.mat || '').trim() || !String(p.ct || '').trim()));
    if (semMat) return n + ': ' + semMat.nome + ' foi adicionado manualmente: matrícula e CT são obrigatórios';
    if (o.pct != null && o.pct !== '' && !(Number.isInteger(Number(o.pct)) && o.pct >= 0 && o.pct <= 100)) return n + ': % de conclusão inválido';
  }
  // a mesma pessoa não pode estar em duas ordens com horários que se sobrepõem
  for (let i = 0; i < ordens.length; i++) for (let k = i + 1; k < ordens.length; k++) {
    const x = ordens[i], y = ordens[k];
    if (min_(x.ini) < min_(y.fim) && min_(y.ini) < min_(x.fim)) {
      const ids = {}; x.pessoas.forEach(p => ids[p.mat || p.nome] = true);
      const p = y.pessoas.find(p => ids[p.mat || p.nome]);
      if (p) return String(p.nome) + ' está em ordens com horários que se sobrepõem (' + x.ini + '–' + x.fim + ' e ' + y.ini + '–' + y.fim + ')';
    }
  }
  return '';
}
function apagarOrdens_(aba, id) {
  if (aba.getLastRow() < 2) return;
  const v = aba.getRange(2, 1, aba.getLastRow() - 1, 1).getDisplayValues();
  for (let i = v.length - 1; i >= 0; i--) if (v[i][0] === id) aba.deleteRow(i + 2);
}
// salvar de novo substitui as ordens da equipe (não duplica)
function gravarOrdens_(id, ordens, s, dia, agora) {
  const aba = planilha_().getSheetByName('ORDENS APONTADAS'), L = mapaLista_();
  apagarOrdens_(aba, id);
  const linhas = ordens.map((o, i) => [id, s.usuario, "'" + dia, i + 1, ctsDe_(o), "'" + o.ordem, o.periodo,
    o.pessoas.map(rotuloPessoa_).join('\n'), o.pessoas.length, o.obs || '', "'" + agora, "'" + o.ini, "'" + o.fim, "'" + dur_(o), pct_(o), o.pessoas.map(p => p.ct || '').join('\n'),
    (L[o.ordem] || {}).desc || '', (L[o.ordem] || {}).area || '', (L[o.ordem] || {}).sub || '', L[o.ordem] ? 'SIM' : (Object.keys(L).length ? 'NÃO' : '')]);
  if (linhas.length) aba.getRange(aba.getLastRow() + 1, 1, linhas.length, linhas[0].length).setValues(linhas);
}
function ordensPorEquipe_(dia, s) {
  const aba = planilha_().getSheetByName('ORDENS APONTADAS'), out = {};
  if (aba.getLastRow() < 2) return out;
  aba.getRange(2, 1, aba.getLastRow() - 1, ABAS['ORDENS APONTADAS'].length).getDisplayValues()
    .filter(r => r[1] === s.usuario && r[2] === String(dia || ''))
    .sort((a, b) => Number(a[3]) - Number(b[3]))
    .forEach(r => (out[r[0]] = out[r[0]] || []).push({ ct: r[4], ordem: r[5], periodo: r[6], obs: r[9], ini: r[11], fim: r[12], pct: r[14] === '' ? null : Number(r[14]),
      desc: r[16], area: r[17], sub: r[18], lista: r[19] === 'SIM' ? true : r[19] === 'NÃO' ? false : null,
      pessoas: lerPessoas_(r[7], r[15]) }));
  return out;
}

/* ---------------- migração: lista de ordens na aba ORDENS ---------------- */

// 1) linhas de lançamento (ID começando com "eq-") que caíram dentro da lista são levadas para ORDENS APONTADAS;
// 2) toda equipe que está na BASE e ainda não está em ORDENS APONTADAS tem as ordens recuperadas a partir da BASE.
function migrarRegistrosDaLista_(ss) {
  const ap = ss.getSheetByName('ORDENS APONTADAS'), lista = ss.getSheetByName('ORDENS'), H = ABAS['ORDENS APONTADAS'];
  const TXT = ['DIA', 'ORDEM', 'ATUALIZADO EM', 'INÍCIO', 'FIM', 'HORAS'].map(n => H.indexOf(n)); // colunas gravadas como texto
  if (lista && lista.getRange(1, 1).getDisplayValue() !== 'ID EQUIPE' && lista.getLastRow() > 1) {
    const v = lista.getRange(2, 1, lista.getLastRow() - 1, Math.max(lista.getLastColumn(), 16)).getDisplayValues(), mover = [];
    for (let i = v.length - 1; i >= 0; i--) if (/^eq-[a-z0-9]+$/.test(String(v[i][0]))) {
      const r = v[i].slice(0, 16).concat(new Array(H.length - 16).fill('')); TXT.forEach(k => { if (r[k] !== '') r[k] = "'" + r[k]; });
      mover.unshift(r); lista.deleteRow(i + 2);
    }
    if (mover.length) ap.getRange(ap.getLastRow() + 1, 1, mover.length, H.length).setValues(mover);
  }
  recuperarOrdensDaBase_(ss);
}
function recuperarOrdensDaBase_(ss) {
  const b = ss.getSheetByName('BASE'), ap = ss.getSheetByName('ORDENS APONTADAS');
  if (!b || b.getLastRow() < 2) return;
  const v = b.getRange(1, 1, b.getLastRow(), b.getLastColumn()).getDisplayValues(), h = v[0], c = n => h.indexOf(n), g = {};
  if (c('ID EQUIPE') < 0) return;
  const ja = {};
  if (ap.getLastRow() > 1) ap.getRange(2, 1, ap.getLastRow() - 1, 1).getDisplayValues().forEach(r => ja[r[0]] = true);
  v.slice(1).forEach(r => {
    const id = r[c('ID EQUIPE')]; if (!/^eq-[a-z0-9]+$/.test(id) || ja[id]) return;
    const k = [id, r[c('ORDEM')], r[c('INÍCIO')]].join('|');
    (g[k] = g[k] || { id: id, r: r, pessoas: [] }).pessoas.push({ nome: r[c('COLABORADOR')], mat: r[c('MATRÍCULA')], ct: r[c('CT')] });
  });
  const porEquipe = {};
  Object.keys(g).forEach(k => (porEquipe[g[k].id] = porEquipe[g[k].id] || []).push(g[k]));
  const linhas = [];
  Object.keys(porEquipe).forEach(id => porEquipe[id].sort((a, b) => String(a.r[c('INÍCIO')]).localeCompare(String(b.r[c('INÍCIO')]))).forEach((x, i) => {
    const r = x.r, m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(r[c('DATA')]), dia = m ? m[3] + '-' + m[2] + '-' + m[1] : r[c('DATA')];
    const o = { ini: r[c('INÍCIO')], fim: r[c('FIM')], pessoas: x.pessoas };
    linhas.push([id, r[c('APONTADOR')], "'" + dia, i + 1, ctsDe_(o), "'" + r[c('ORDEM')], r[c('PERÍODO')], x.pessoas.map(rotuloPessoa_).join('\n'), x.pessoas.length,
      r[c('OBSERVAÇÃO')], "'" + r[c('ATUALIZADO EM')], "'" + o.ini, "'" + o.fim, min_(o.ini) != null && min_(o.fim) != null ? "'" + dur_(o) : '',
      c('% CONCLUSÃO') >= 0 && r[c('% CONCLUSÃO')] !== '' ? Number(r[c('% CONCLUSÃO')]) : '', x.pessoas.map(p => p.ct || '').join('\n'), '', '', '', '']);
  }));
  if (linhas.length) ap.getRange(ap.getLastRow() + 1, 1, linhas.length, linhas[0].length).setValues(linhas);
}

/* ---------------- campo: aba BASE no formato de lançamento (IW44) ---------------- */

// apaga as linhas da equipe na BASE e devolve a OPERAÇÃO que alguém já tiver preenchido (para não perder ao salvar de novo)
const CB_ = n => ABAS.BASE.indexOf(n); // índice da coluna na BASE
const chaveOp_ = (ordem, mat, nome, ini) => [String(ordem), mat || '', nome, ini].join('|');
// lê a OPERAÇÃO já preenchida numa BASE (qualquer versão), pela posição das colunas no cabeçalho dela
function lerOperacoes_(aba, soId) {
  const guard = {};
  if (!aba || aba.getLastRow() < 2) return guard;
  const v = aba.getRange(1, 1, aba.getLastRow(), aba.getLastColumn()).getDisplayValues(), h = v[0], c = n => h.indexOf(n);
  for (let i = 1; i < v.length; i++) {
    const r = v[i];
    if (soId && r[c('ID EQUIPE')] !== soId) continue;
    if (r[c('OPERAÇÃO')]) guard[chaveOp_(r[c('ORDEM')], r[c('MATRÍCULA')], r[c('COLABORADOR')], r[c('INÍCIO')])] = r[c('OPERAÇÃO')];
  }
  return guard;
}
// apaga as linhas da equipe na BASE e devolve a OPERAÇÃO que alguém já tiver preenchido (para não perder ao salvar de novo)
function apagarBase_(aba, id) {
  const guard = lerOperacoes_(aba, id);
  if (aba.getLastRow() < 2) return guard;
  const v = aba.getRange(2, CB_('ID EQUIPE') + 1, aba.getLastRow() - 1, 1).getDisplayValues();
  for (let i = v.length - 1; i >= 0; i--) if (v[i][0] === id) aba.deleteRow(i + 2);
  return guard;
}
function linhaBase_(dia, o, p, usuario, id, agora, guard) {
  const [y, m, d] = String(dia).split('-').map(Number), r = new Array(ABAS.BASE.length).fill('');
  const put = (n, v) => r[CB_(n)] = v;
  put('DATA', new Date(y, m - 1, d)); put('ORDEM', Number(o.ordem)); put('OPERAÇÃO', guard[chaveOp_(o.ordem, p.mat, p.nome, o.ini)] || '');
  put('CT', p.ct || o.ct); put('MATRÍCULA', "'" + (p.mat || '')); put('COLABORADOR', p.nome); put('INÍCIO', o.ini ? "'" + o.ini : ''); put('FIM', o.fim ? "'" + o.fim : '');
  put('HORAS', min_(o.ini) != null && min_(o.fim) != null ? Math.round((min_(o.fim) - min_(o.ini)) / 60 * 100) / 100 : '');
  put('UNIDADE', 'H'); put('PERÍODO', o.periodo); put('% CONCLUSÃO', pct_(o)); put('OBSERVAÇÃO', o.obs || ''); put('APONTADOR', usuario);
  put('ID EQUIPE', id); put('ATUALIZADO EM', "'" + agora);
  return r;
}
function escreverBase_(aba, linhas) {
  if (!linhas.length) return;
  linhas.sort((a, b) => a[CB_('DATA')] - b[CB_('DATA')] || a[CB_('ORDEM')] - b[CB_('ORDEM')] || String(a[CB_('INÍCIO')]).localeCompare(String(b[CB_('INÍCIO')])) || String(a[CB_('COLABORADOR')]).localeCompare(String(b[CB_('COLABORADOR')])));
  const r = aba.getLastRow() + 1, n = linhas.length;
  aba.getRange(r, 1, n, linhas[0].length).setValues(linhas);
  aba.getRange(r, CB_('DATA') + 1, n, 1).setNumberFormat('dd/MM/yyyy');
  aba.getRange(r, CB_('HORAS') + 1, n, 1).setNumberFormat('0.00');
  aba.getRange(r, CB_('OPERAÇÃO') + 1, n, 1).setBackground('#ffff00');
}
function gravarBase_(it, s, agora) {
  const aba = planilha_().getSheetByName('BASE'), guard = apagarBase_(aba, it.id), linhas = [];
  (it.ordens || []).forEach(o => (o.pessoas || []).forEach(p => linhas.push(linhaBase_(it.dia, o, p, s.usuario, it.id, agora, guard))));
  escreverBase_(aba, linhas);
}
// refaz a BASE inteira a partir da aba ORDENS (quando o formato da BASE muda): todas as equipes salvas entram, OPERAÇÃO preservada
function reconstruirBase_(ss, guard) {
  const aba = ss.getSheetByName('BASE'), ord = ss.getSheetByName('ORDENS APONTADAS');
  if (!ord || ord.getLastRow() < 2) return;
  const h = ABAS['ORDENS APONTADAS'], c = n => h.indexOf(n), linhas = [];
  ord.getRange(2, 1, ord.getLastRow() - 1, h.length).getDisplayValues().forEach(r => {
    const o = { ct: r[c('CT')], ordem: r[c('ORDEM')], periodo: r[c('PERÍODO')], obs: r[c('OBSERVAÇÃO')], ini: r[c('INÍCIO')], fim: r[c('FIM')],
      pct: r[c('% CONCLUSÃO')] === '' || r[c('% CONCLUSÃO')] == null ? null : Number(r[c('% CONCLUSÃO')]) };
    lerPessoas_(r[c('PESSOAS')], r[c('CT PESSOAS')]).forEach(p => linhas.push(linhaBase_(r[c('DIA')], o, p, r[c('USUÁRIO')], r[c('ID EQUIPE')], r[c('ATUALIZADO EM')], guard)));
  });
  escreverBase_(aba, linhas);
}

/* ---------------- campo: "Lançar o dia" (e-mail com a tabela das equipes) ---------------- */

function lancamentosDia_(dia, s) {
  const aba = planilha_().getSheetByName('LANCAMENTOS');
  if (aba.getLastRow() < 2) return [];
  return aba.getRange(2, 1, aba.getLastRow() - 1, 6).getDisplayValues().filter(r => r[1] === s.usuario && r[2] === String(dia || ''));
}
function ultimoLancamento_(dia, s) {
  const l = lancamentosDia_(dia, s); if (!l.length) return null;
  const r = l[l.length - 1]; return { em: r[0], n: Number(r[3]), envio: Number(r[4]) };
}
const h_ = x => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function lancarDia_(p, s) {
  if (!/@/.test(DESTINO_CAMPO)) return { ok: false, erro: 'o e-mail de destino não foi configurado no Apps Script (DESTINO_CAMPO)' };
  const dia = String(p.dia || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return { ok: false, erro: 'dia inválido' };
  const its = equipesDia_(dia, s).sort((a, b) => String(a.criado).localeCompare(String(b.criado)));
  if (!its.length) return { ok: false, erro: 'nenhuma equipe salva neste dia' };
  // o aparelho manda a lista de equipes que está vendo; se o servidor tiver outra, o e-mail sairia diferente
  if (its.map(x => x.id).sort().join(',') !== (p.ids || []).slice().sort().join(',')) return { ok: false, erro: 'o servidor ainda não tem todas as equipes deste dia: tente de novo em instantes' };
  const semOrdem = its.findIndex(x => !x.ordens.length);
  if (semOrdem >= 0) return { ok: false, erro: 'a equipe ' + (semOrdem + 1) + ' está sem ordem: edite e complete antes de lançar' };
  const semPct = its.findIndex(x => x.ordens.some(o => o.pct == null));
  if (semPct >= 0) return { ok: false, erro: 'a equipe ' + (semPct + 1) + ' tem ordem sem % de conclusão: edite e complete antes de lançar' };
  const semHora = its.findIndex(x => x.ordens.some(o => !o.ini || !o.fim));
  if (semHora >= 0) return { ok: false, erro: 'a equipe ' + (semHora + 1) + ' tem ordem sem horário: edite e complete antes de lançar' };

  const [y, m, d] = dia.split('-').map(Number), br = dia.split('-').reverse().join('/');
  const sem = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const envio = lancamentosDia_(dia, s).length + 1, n = its.length;
  const hora = iso => { const t = new Date(iso); return isNaN(t) ? '' : Utilities.formatDate(t, 'America/Sao_Paulo', 'HH:mm'); };
  const assunto = 'APONTAMENTO INTERNO | ' + br + ' | ' + n + (n > 1 ? ' equipes' : ' equipe') + ' | ' + s.usuario + (envio > 1 ? ' | REENVIO ' + envio : '');
  const cab = ['Equipe', 'CT', 'Ordem', 'Descrição', 'Período', 'Início', 'Fim', 'Horas', '% concl.', 'Pessoas', 'Observação', 'Clima', 'Condição de trabalho'];
  const nOrd = its.reduce((a, x) => a + x.ordens.length, 0);
  const td = 'padding:6px 10px;border:1px solid #D6DCE6;font:13px Arial,sans-serif;color:#1C2230;vertical-align:top', tdn = td + ';white-space:nowrap';
  const html = '<div style="font:14px Arial,sans-serif;color:#1C2230">'
    + '<p style="margin:0 0 4px;font-size:16px;color:#0032A0"><b>Apontamento Interno · ' + h_(br) + ' (' + h_(sem) + ')</b></p>'
    + '<p style="margin:0 0 12px;color:#5E6878">Apontador: <b>' + h_(s.usuario) + '</b> · ' + n + (n > 1 ? ' equipes' : ' equipe') + ' · ' + nOrd + (nOrd > 1 ? ' ordens' : ' ordem')
    + (envio > 1 ? ' · <b style="color:#a8231b">reenvio ' + envio + ' (substitui o anterior)</b>' : '') + '</p>'
    + '<table style="border-collapse:collapse"><tr>' + cab.map(c => '<th style="' + td + ';background:#0032A0;color:#fff;text-align:left">' + h_(c) + '</th>').join('') + '</tr>'
    + its.map((x, i) => x.ordens.map(o => '<tr' + (i % 2 ? ' style="background:#F6F8FB"' : '') + '><td style="' + tdn + '">Equipe ' + (i + 1) + '</td><td style="' + tdn + '">' + h_(o.ct)
      + '</td><td style="' + tdn + ';font-family:Consolas,monospace">' + h_(o.ordem) + '</td><td style="' + td + '">' + (o.desc ? h_(o.desc) : o.lista === false ? '<i style="color:#a8231b">fora da lista</i>' : '') + '</td><td style="' + tdn + '">' + h_(o.periodo) + '</td><td style="' + tdn + '">' + h_(o.ini) + '</td><td style="' + tdn + '">' + h_(o.fim) + '</td><td style="' + tdn + '">' + h_(dur_(o)) + '</td><td style="' + tdn + ';text-align:right">' + (o.pct == null ? '' : h_(o.pct) + '%') + '</td><td style="' + tdn + '">' + o.pessoas.map(p => h_(rotuloPessoa_(p))).join('<br>')
      + '</td><td style="' + td + '">' + h_(o.obs || '') + '</td><td style="' + td + '">' + h_(x.clima) + '</td><td style="' + td + '">' + h_(x.cond) + '</td></tr>').join('')).join('')
    + '</table><p style="margin:14px 0 0;font-size:12px;color:#5E6878">Enviado pelo formulário de Apontamento Interno.</p></div>';
  const texto = 'Apontamento Interno · ' + br + ' (' + sem + ')\nApontador: ' + s.usuario + '\n\n'
    + its.map((x, i) => 'Equipe ' + (i + 1) + ' · clima ' + x.clima + ' · ' + x.cond + '\n' + x.ordens.map(o => '  - ' + o.ordem + (o.desc ? ' ' + o.desc : o.lista === false ? ' (fora da lista)' : '') + ' · ' + o.ct + ' · ' + o.periodo + ' ' + o.ini + '–' + o.fim + (o.pct == null ? '' : ' · ' + o.pct + '%') + ' · '
      + o.pessoas.map(rotuloPessoa_).join(', ') + (o.obs ? ' · Obs.: ' + o.obs : '')).join('\n')).join('\n');
  // planilha de lançamento (IW44) montada no aparelho, com as mesmas colunas da aba BASE
  const anexos = [];
  if (p.arquivo && String(p.arquivo).length < 7000000) {
    const xlsx = Utilities.newBlob(Utilities.base64Decode(p.arquivo), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'LANCAMENTO_IW44_' + dia + '_' + s.usuario + (envio > 1 ? '_REENVIO' + envio : '') + '.xlsx');
    anexos.push(xlsx);
    try { subpasta_(pasta_(), 'Lançamentos').createFile(xlsx); } catch (e) {} // cópia no Drive
  }
  MailApp.sendEmail({ to: DESTINO_CAMPO, subject: assunto, body: texto + (anexos.length ? '\n\nPlanilha de lançamento (IW44) em anexo.' : ''),
    htmlBody: html.replace('</table>', '</table>' + (anexos.length ? '<p style="margin:12px 0 0;font:13px Arial,sans-serif">Planilha de lançamento (IW44) em anexo: <b>' + h_(anexos[0].getName()) + '</b></p>' : '')),
    attachments: anexos, name: 'Apontamento Interno' });
  const agora = new Date().toISOString();
  planilha_().getSheetByName('LANCAMENTOS').appendRow(["'" + agora, s.usuario, "'" + dia, n, envio, DESTINO_CAMPO]);
  return { ok: true, n: n, envio: envio, em: agora };
}

function equipesDia_(dia, s) {
  const aba = planilha_().getSheetByName('EQUIPES');
  if (aba.getLastRow() < 2) return [];
  const ords = ordensPorEquipe_(dia, s);
  return aba.getRange(2, 1, aba.getLastRow() - 1, 9).getDisplayValues()
    .filter(r => r[1] === s.usuario && r[2] === String(dia || '') && r[8] !== 'SIM')
    .map(r => ({ id: r[0], dia: r[2], periodo: r[3], clima: r[4], cond: r[5], criado: r[6], ordens: ords[r[0]] || [] }));
}

/* ---------------- login e sessão ---------------- */

function acharUsuario_(nome) {
  const alvo = String(nome || '').trim().toLowerCase();
  const k = Object.keys(USUARIOS).find(x => x.toLowerCase() === alvo);
  return k ? { usuario: k, senha: String(USUARIOS[k].senha), nivel: USUARIOS[k].nivel } : null;
}

// 5 erros seguidos no mesmo usuário bloqueiam por 15 minutos (as senhas são curtas)
function entrar_(usuario, senha) {
  const cache = CacheService.getScriptCache(), k = 'falhas_' + String(usuario || '').trim().toLowerCase();
  const falhas = Number(cache.get(k) || 0);
  if (falhas >= 5) return { ok: false, erro: 'muitas tentativas erradas: espere 15 minutos' };
  const u = acharUsuario_(usuario);
  if (!u || u.senha === 'TROQUE_AQUI' || String(senha || '') !== u.senha) {
    cache.put(k, String(falhas + 1), 900);
    return { ok: false, erro: 'usuário ou senha incorretos' };
  }
  cache.remove(k);
  const expira = Date.now() + SESSAO_DIAS * 864e5;
  return { ok: true, usuario: u.usuario, nivel: u.nivel, token: criarToken_(u, expira), expira: expira };
}

// segredo do servidor, criado sozinho na primeira vez (fica nas propriedades do script, nunca no código)
function segredo_() {
  const pr = PropertiesService.getScriptProperties();
  let x = pr.getProperty('SEGREDO');
  if (!x) { x = Utilities.getUuid() + Utilities.getUuid(); pr.setProperty('SEGREDO', x); }
  return x;
}
function assinar_(txt) {
  return Utilities.computeHmacSha256Signature(txt, segredo_()).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
// sessão = usuário|nível|validade, assinada com o segredo + a senha atual (trocar a senha invalida as sessões)
function criarToken_(u, expira) {
  const corpo = Utilities.base64EncodeWebSafe(u.usuario + '|' + u.nivel + '|' + expira);
  return corpo + '.' + assinar_(corpo + '|' + u.senha);
}
function lerToken_(t) {
  const partes = String(t || '').split('.');
  if (partes.length !== 2) return null;
  let dados;
  try { dados = Utilities.newBlob(Utilities.base64DecodeWebSafe(partes[0])).getDataAsString().split('|'); } catch (e) { return null; }
  const u = acharUsuario_(dados[0]);
  if (!u || u.senha === 'TROQUE_AQUI' || u.nivel !== dados[1] || Number(dados[2]) < Date.now()) return null;
  return assinar_(partes[0] + '|' + u.senha) === partes[1] ? { usuario: u.usuario, nivel: u.nivel } : null;
}

function comTrava_(fn) {
  const trava = LockService.getScriptLock();
  try { trava.waitLock(20000); return resp(fn()); }
  catch (err) { return resp({ ok: false, erro: String(err) }); }
  finally { try { trava.releaseLock(); } catch (e) {} }
}

function pasta_() {
  const it = DriveApp.getFoldersByName(PASTA);
  return it.hasNext() ? it.next() : DriveApp.createFolder(PASTA);
}

function subpasta_(pai, nome) {
  const it = pai.getFoldersByName(nome);
  return it.hasNext() ? it.next() : pai.createFolder(nome);
}

// A planilha é aberta uma vez por pedido. A preparação das abas (criar, migrar a BASE antiga) roda só quando
// falta alguma aba ou a versão mudou, e tenta de novo se outro pedido estiver mexendo nas abas ao mesmo tempo.
let SS_ = null;
const VERSAO_ABAS = '13';
function planilha_() {
  if (SS_) return SS_;
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('BASE_ID');
  let ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('Base - Apontamento Interno');
    DriveApp.getFileById(ss.getId()).moveTo(pasta_());
    props.setProperty('BASE_ID', ss.getId());
  }
  const nomes = ss.getSheets().map(a => a.getName());
  if (props.getProperty('ABAS_V') !== VERSAO_ABAS || Object.keys(ABAS).some(n => nomes.indexOf(n) < 0)) {
    for (let t = 0; ; t++) {
      try { prepararAbas_(ss); break; }
      catch (e) { if (t >= 2) throw e; Utilities.sleep(800 * (t + 1)); SpreadsheetApp.flush(); ss = SpreadsheetApp.openById(ss.getId()); }
    }
    props.setProperty('ABAS_V', VERSAO_ABAS);
  }
  SS_ = ss;
  return ss;
}

function prepararAbas_(ss) {
  // versão anterior: a aba BASE era do fluxo do analista. Agora BASE é a de lançamento (IW44).
  // Se a antiga tiver dados, ela é renomeada (nada é apagado); se estiver só com o cabeçalho, sai.
  // Antes os lançamentos ficavam na aba ORDENS. Se ela ainda for a de lançamentos, só muda de nome.
  const ordAnt = ss.getSheetByName('ORDENS');
  if (ordAnt && !ss.getSheetByName('ORDENS APONTADAS') && ordAnt.getRange(1, 1).getDisplayValue() === 'ID EQUIPE') ordAnt.setName('ORDENS APONTADAS');
  // BASE de lançamento de outra versão (outras colunas): é refeita a partir da aba ORDENS APONTADAS, mantendo a OPERAÇÃO preenchida.
  const bAnt = ss.getSheetByName('BASE');
  let refazer = !bAnt, guard = {};
  if (bAnt) {
    const cab = bAnt.getRange(1, 1, 1, Math.max(1, bAnt.getLastColumn())).getDisplayValues()[0].join('|');
    if (cab !== ABAS.BASE.join('|')) {
      if (bAnt.getRange(1, 1).getDisplayValue() === 'DATA') { guard = lerOperacoes_(bAnt); ss.deleteSheet(bAnt); }
      else if (bAnt.getLastRow() > 1) bAnt.setName('BASE ANTIGA ' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd HHmm'));
      else ss.deleteSheet(bAnt);
      refazer = true;
    }
  }
  Object.keys(ABAS).forEach(nome => {
    let aba = ss.getSheetByName(nome);
    if (!aba) {
      aba = ss.insertSheet(nome);
      aba.appendRow(ABAS[nome]);
      aba.setFrozenRows(1);
      aba.getRange(1, 1, 1, ABAS[nome].length).setFontWeight('bold').setBackground('#1d6a48').setFontColor('#ffffff');
      if (nome === 'BASE') { aba.getRange(1, 3, aba.getMaxRows(), 1).setBackground('#ffff00'); aba.getRange(1, 3).setFontColor('#000000'); } // OPERAÇÃO em amarelo
    } else if (nome !== 'FUNCIONARIOS' && aba.getLastColumn() < ABAS[nome].length) { // coluna nova numa versão mais recente (FUNCIONARIOS: cabeçalho é seu)
      aba.getRange(1, 1, 1, ABAS[nome].length).setValues([ABAS[nome]]).setFontWeight('bold').setBackground('#1d6a48').setFontColor('#ffffff');
    }
  });
  migrarRegistrosDaLista_(ss);
  if (refazer) reconstruirBase_(ss, guard);
  const sobra = ss.getSheetByName('Página1') || ss.getSheetByName('Sheet1');
  if (sobra && ss.getSheets().length > 1) ss.deleteSheet(sobra);
}

function resp(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Rode uma vez pelo editor: autoriza Gmail/Drive/Planilhas e cria a planilha "Base - Apontamento Interno"
function testarAutorizacao() {
  const ss = planilha_();
  Logger.log('Planilha: ' + ss.getUrl());
  Logger.log('E-mails restantes hoje: ' + MailApp.getRemainingDailyQuota());
  Object.keys(USUARIOS).forEach(k => { if (USUARIOS[k].senha === 'TROQUE_AQUI') Logger.log('ATENÇÃO: troque a senha do usuário ' + k + ' em USUARIOS.'); });
  if (!/@/.test(DESTINO_CAMPO)) Logger.log('ATENÇÃO: coloque o e-mail de destino em DESTINO_CAMPO.');
}
