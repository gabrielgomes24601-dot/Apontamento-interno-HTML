# Apontamento Interno

Formulário web (PWA) de apontamento das equipes internas da manutenção: cada equipe com período, clima, pessoas e ordens
(início, fim, % de conclusão), e "Lançar o dia" (e-mail com a tabela + Excel no modelo IW44).

- `index.html` – o formulário (HTML/CSS/JS num arquivo só, sem bibliotecas)
- `sw.js` – service worker (cache `ai-vN`; aumente a cada publicação)
- `logo-lins.jpg` – logo da tela de login
- `google-apps-script/Codigo.gs` – servidor (Google Apps Script)

## Planilha (abas usadas)
ORDENS (sua lista, só leitura) · ORDENS APONTADAS · EQUIPES · BASE (IW44) · LANCAMENTOS · FUNCIONARIOS

## Ligar o servidor
1. script.google.com → Novo projeto → apague o conteúdo e cole `google-apps-script/Codigo.gs` (um arquivo só).
2. Coloque as senhas em `USUARIOS` e o e-mail em `DESTINO_CAMPO` **só no Apps Script** (aqui no GitHub fica `TROQUE_AQUI`).
3. Rode `testarAutorizacao` e autorize.
4. Implantar → Nova implantação → App da Web · Executar como: eu · Acesso: Qualquer pessoa.
5. Copie a URL `/exec` para `ENVIO_URL` no `index.html`.

Os funcionários não ficam no código (o repositório é público): ficam na aba FUNCIONARIOS (o analista também cadastra pelo botão "Cadastro").
