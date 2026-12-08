# NOC Mobile — Monitor de Serviços

Página mobile (PWA) com o status dos serviços que o NOC acompanha: Vivo,
Claro, Mundivox, Megatelecom, Oracle Cloud, AWS, Google Cloud, NICE CXone
e Citrix Cloud. Publicada no GitHub Pages em
https://lpshadow17.github.io/Monitor-servicos/.

## Como funciona

São três camadas, e nenhuma delas depende da outra para a página abrir:

1. **`status.json` é a fonte da verdade.** A página renderiza todos os
   serviços a partir dele. Cada serviço tem `id`, `nome`, `grupo`,
   `status` (`green`, `yellow` ou `red`) e `url` (página oficial de
   status, Downdetector ou site oficial). O status geral é calculado:
   vermelho se algum serviço estiver vermelho, amarelo se algum estiver
   amarelo, verde só se todos estiverem verdes.
2. **Atualização automática pelo GitHub Actions.**
   `.github/workflows/update-status.yml` roda a cada 15 minutos (e pode
   ser disparado manualmente) e executa `scripts/update-status.mjs`
   (Node, sem dependências), que consulta as fontes oficiais e reescreve
   o `status.json` — e faz commit — só quando algum status muda. Se uma
   fonte falhar, o último valor conhecido é mantido.
3. **Verificação ao vivo no navegador.** Ao abrir a página, o
   JavaScript busca os endpoints com CORS liberado e sobrescreve o
   `status.json` quando há dado fresco. Se a busca ao vivo falhar, a
   página mantém o valor do `status.json` sem quebrar.

## O que é ao vivo de verdade e o que não é

| Serviço | Ao vivo no navegador | Via GitHub Actions | Só link |
|---|---|---|---|
| Google Cloud | ✅ `status.cloud.google.com/incidents.json` (CORS `*`) | ✅ | |
| AWS | ✅ `status.aws.amazon.com/rss/all.rss` (CORS `*`) | ✅ | |
| NICE CXone Expert US | ✅ API Statuspage `status.us.expert.nicecxone.com/api/v2/summary.json` (CORS `*`) | ✅ | |
| Oracle Cloud | ✅ `ocistatus.oraclecloud.com/api/v2/status.json` (CORS `*`) | ✅ | |
| Citrix Cloud | ❌ sem CORS no navegador | ✅ `status.cloud.com/api/incidents` | |
| Vivo | | | ✅ Downdetector (não há página oficial de status) |
| Claro | | | ✅ Downdetector (não há página oficial de status) |
| Mundivox | | | ✅ site oficial (não há página pública de status) |
| Megatelecom | | | ✅ site oficial (não há página pública de status) |

Detalhes das regras de status (o que conta como verde/amarelo/vermelho)
estão comentadas no `scripts/update-status.mjs` e no `<script>` do
`index.html`.

## Notificações push

Quando um serviço muda para atenção ou indisponível (ou volta ao normal),
a rotina do GitHub Actions envia um push para o celular. Só dispara em
mudança, para não repetir a cada 15 minutos.

Como funciona:

1. A página registra o service worker (`sw.js`) e pede permissão para
   notificações. A chave pública VAPID está no `index.html` e no
   `scripts/update-status.mjs`.
2. Ao ativar, a página mostra a inscrição do aparelho. Ela precisa ser
   salva como segredo `PUSH_SUBSCRIPTION` no repositório (Settings →
   Secrets and variables → Actions → New repository secret).
3. A chave privada VAPID fica no segredo `VAPID_PRIVATE_KEY` (mesmo
   lugar). Sem esses dois segredos, a rotina atualiza o status
   normalmente, mas não envia push.
4. O workflow (`.github/workflows/update-status.yml`) instala a
   biblioteca `web-push` e passa os segredos para o
   `scripts/update-status.mjs`, que envia o push quando há mudança.

Se a inscrição expirar (por exemplo, ao limpar os dados do navegador),
basta ativar as notificações de novo na página e atualizar o segredo
`PUSH_SUBSCRIPTION` com a nova inscrição.

## Como publicar (GitHub Pages)

1. No repositório, vá em **Settings → Pages**.
2. Em **Build and deployment → Source**, escolha **Deploy from a branch**.
3. Branch **main**, pasta **/(root)**. Salve.
4. A página fica em `https://<usuario>.github.io/Monitor-servicos/`.

O GitHub Actions já vem habilitado por padrão; o primeiro commit do
`status.json` dispara a primeira verificação em até 15 minutos (ou use
**Actions → Atualizar status dos serviços → Run workflow** para rodar
na hora).

## Estrutura

```
index.html                  Página (CSS só no <style>, JS no fim do <body>)
status.json                 Status atual dos 9 serviços
manifest.json               PWA (nome, cores, ícones)
icon-192.png / icon-512.png Ícones do PWA
scripts/update-status.mjs   Atualizador (Node, sem dependências)
.github/workflows/update-status.yml   Agendamento (15 min + manual)
```

## Corrigido nesta versão (dez/2026)

- O `<script>` que carregava o `status.json` estava **dentro** da tag
  `<style>` e nunca executava; agora ele está no fim do `<body>`.
- O script antigo referenciava os IDs `ms-status` e
  `ultimaAtualizacao`, que não existiam na página; agora a página
  renderiza os serviços a partir do `status.json` e mostra a última
  atualização.
- Os status não são mais fixos no HTML (o `status.json` era de
  14/08/2026): agora há atualização automática a cada 15 min pelo
  Actions e verificação ao vivo no navegador a cada 5 min.
- Incluídos Mundivox e Megatelecom, e cada serviço ganhou link para sua
  página oficial de status (ou Downdetector / site oficial, quando não
  há página de status).
