# Apontamento Interno

Formulário web (PWA) de apontamento diário de horas por ordem + RDO em PDF por equipe.
Modelo adaptado do "Apontamento Terceiros Entressafra" — as dinâmicas e perguntas ainda serão ajustadas.

- `index.html` – o formulário (HTML/CSS/JS num arquivo só, sem bibliotecas)
- `base.json` – base de ordens (gerada por `ferramentas/gerar_base.py`)
- `sw.js` – service worker (cache `ai-vN`; aumente a cada publicação)
- `google-apps-script/Codigo.gs` – servidor (Google Apps Script)

## Ligar o servidor
1. script.google.com → Novo projeto → apague o conteúdo e cole `google-apps-script/Codigo.gs` (um arquivo só).
2. Troque a `SENHA_MESTRE` **só no Apps Script** (aqui no GitHub fica `TROQUE_AQUI`).
3. Rode `testarAutorizacao` e autorize.
4. Implantar → Nova implantação → App da Web · Executar como: eu · Acesso: Qualquer pessoa.
5. Copie a URL `/exec` para `ENVIO_URL` no `index.html`.

Os funcionários não ficam no código (o repositório é público): cadastre-os na Área do administrador.
