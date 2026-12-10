// Atualizador de status dos serviços do NOC Mobile.
// Roda no GitHub Actions (a cada 15 min + disparo manual) e reescreve
// status.json quando algum status muda. Node 18+ (fetch global), sem
// dependências. Cada fonte é consultada com tolerância a falha: se uma
// fonte falhar, mantém o último valor conhecido e segue com as demais.
// Nada aqui é executado no navegador; este script roda no servidor do
// Actions (sem problema de CORS). Para rodar local: `node scripts/update-status.mjs`.
//
// Fontes verificadas em 08/12/2026:
// - Google Cloud: https://status.cloud.google.com/incidents.json
//   (JSON; incidente ativo = item sem "end"; CORS * liberado no navegador)
// - AWS: https://status.aws.amazon.com/rss/all.rss
//   (RSS; evento aberto = atualização mais recente sem linguagem de
//   resolução; CORS * liberado no navegador)
// - NICE CXone Expert US: https://status.us.expert.nicecxone.com/api/v2/summary.json
//   (API Statuspage; indicator none/minor/major/critical; CORS *)
// - Oracle Cloud: https://ocistatus.oraclecloud.com/api/v2/status.json
//   (indicator none/minor/major/critical; CORS *)
// - Citrix Cloud: https://status.cloud.com/api/incidents
//   (array; vazio = sem incidente ativo; SEM CORS — só funciona aqui,
//   no servidor, por isso não há verificação ao vivo no navegador)
// - Vivo, Claro: sem página oficial de status (só Downdetector, sem API
//   pública) — status mantido manualmente no status.json.
// - Mundivox, Megatelecom: sem página pública de status — idem.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DIR = dirname(fileURLToPath(import.meta.url));
const STATUS_PATH = join(DIR, '..', 'status.json');
const LICOES_PATH = join(DIR, '..', 'licoes.json');

const FONTES = {
  gcp: 'https://status.cloud.google.com/incidents.json',
  aws: 'https://status.aws.amazon.com/rss/all.rss',
  nice: 'https://status.us.expert.nicecxone.com/api/v2/summary.json',
  oracle: 'https://ocistatus.oraclecloud.com/api/v2/status.json',
  citrix: 'https://status.cloud.com/api/incidents',
};

// Chave pública VAPID (pode ficar no código: é pública por definição).
// A privada fica só no segredo VAPID_PRIVATE_KEY do repositório.
const VAPID_PUBLIC_KEY = 'BG4j3AjPfuzot_wbhKm26186bqdIvFoq14qy4WpTVAUlttq6GTFL5hmJwau_ppu2txF8L0RVsZYCRWJnST7MlXc';
const VAPID_SUBJECT = 'https://lpshadow17.github.io/Monitor-servicos/';
const SITE_URL = 'https://lpshadow17.github.io/Monitor-servicos/';

function agoraIso() {
  // ISO com offset -03:00 (America/Sao_Paulo).
  const d = new Date(Date.now() - 3 * 60 * 60 * 1000);
  return d.toISOString().replace('Z', '-03:00');
}

async function buscar(url, ms = 20000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  return res;
}

function indicadorParaStatus(indicator) {
  if (indicator === 'none') return 'green';
  if (indicator === 'minor') return 'yellow';
  if (indicator === 'major' || indicator === 'critical') return 'red';
  return null;
}

async function verificarGCP() {
  const data = await (await buscar(FONTES.gcp)).json();
  const emAndamento = data.filter((i) => !i.end);
  return emAndamento.length > 0 ? 'yellow' : 'green';
}

function extrairTag(bloco, tag) {
  const m = bloco.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!m) return '';
  return m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
}

async function verificarAWS() {
  const xml = await (await buscar(FONTES.aws)).text();
  const itens = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  if (itens.length === 0) return null;
  // O feed da AWS mantém no topo atualizações antigas de um incidente
  // regional de longa duração (Oriente Médio, mar–set/2026) que nunca
  // recebeu linguagem de resolução. Sem filtro de recência, a AWS
  // ficaria amarela para sempre. Só conta como atenção um item
  // publicado nos últimos 7 dias e sem linguagem de resolução.
  const seteDiasAtras = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recentes = itens.filter((item) => {
    const data = Date.parse(extrairTag(item, 'pubDate'));
    return !Number.isNaN(data) && data >= seteDiasAtras;
  });
  if (recentes.length === 0) return 'green';
  const desc = extrairTag(recentes[0], 'description');
  const resolvido = /resolv|operating normally/i.test(desc);
  return resolvido ? 'green' : 'yellow';
}

async function verificarNICE() {
  const data = await (await buscar(FONTES.nice)).json();
  const status = indicadorParaStatus(data.status && data.status.indicator);
  if (!status) return null;
  if (status === 'green' && data.unresolved_incidents && data.unresolved_incidents.length > 0) {
    return 'yellow';
  }
  return status;
}

async function verificarOracle() {
  const data = await (await buscar(FONTES.oracle)).json();
  return indicadorParaStatus(data.status && data.status.indicator);
}

async function verificarCitrix() {
  const data = await (await buscar(FONTES.citrix)).json();
  if (!Array.isArray(data)) return null;
  // A API devolve [] sem incidente ativo. Qualquer item é tratado como
  // atenção (o formato detalhado não foi observável com a lista vazia).
  return data.length > 0 ? 'yellow' : 'green';
}

const VERIFICADORES = {
  gcp: verificarGCP,
  aws: verificarAWS,
  nice: verificarNICE,
  oracle: verificarOracle,
  citrix: verificarCitrix,
};

function rotulo(status) {
  return status === 'green' ? 'Operacional' : status === 'yellow' ? 'Atenção' : 'Indisponível';
}

// Verifica lições com horário de aviso chegado e ainda não concluídas e
// envia um push para a inscrição do Gustavo. A rotina roda a cada 15 min,
// então o aviso REPETE a cada 15 min até a lição ser concluída ou até o
// horário de corte (repetirAte, padrão 20:00 do dia da entrega). A
// conclusão é o campo concluida no licoes.json: o botão "Fiz" do push
// abre o formulário do Google para enviar a foto da lição feita — não
// marca nada sozinho. O servidor só fica sabendo quando o Fabio vê a
// foto, confirma, e o campo é atualizado.
// Sem PUSH_SUBSCRIPTION_GUSTAVO, apenas registra e segue.
async function verificarLicoes() {
  let dados;
  try {
    dados = JSON.parse(readFileSync(LICOES_PATH, 'utf8'));
  } catch {
    console.log('licoes.json não encontrado; pulando lembretes de lição.');
    return false;
  }
  const agora = new Date();
  const hojeSP = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(agora);
  console.log(`Horário atual da execução: ${agora.toISOString()}`);
  console.log(`Data em São Paulo: ${hojeSP}`);
  const devidas = (dados.licoes || []).filter((l) => {
    if (l.concluida) return false;
    if (l.data !== hojeSP) return false;
    const inicio = new Date(`${l.data}T${l.hora}:00-03:00`);
    const fim = new Date(`${l.data}T${l.repetirAte || '20:00'}:00-03:00`);
    return inicio <= agora && agora < fim;
  });
  if (devidas.length === 0) {
    console.log('Nenhuma lição elegível para push nesta execução.');
    return false;
  }
  console.log(`Lições elegíveis: ${devidas.map((l) => l.id).join(', ')}`);
  const subscriptionRaw = process.env.PUSH_SUBSCRIPTION_GUSTAVO;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
  if (!subscriptionRaw || !vapidPrivateKey) {
    console.log('Lembrete de lição devido, mas sem PUSH_SUBSCRIPTION_GUSTAVO ou VAPID_PRIVATE_KEY; pulando.');
    return false;
  }
  let subscription;
  try {
    subscription = JSON.parse(subscriptionRaw);
  } catch {
    console.log('PUSH_SUBSCRIPTION_GUSTAVO inválido (não é JSON); pulando lembrete.');
    return false;
  }
  let webpush;
  try {
    // web-push 3.x expõe as funções em .default; a 4.x é ESM puro e só
    // tem exports nomeados. Aceita os dois formatos.
    const mod = await import('web-push');
    webpush = mod.default ?? mod;
  } catch {
    console.log('Biblioteca web-push não instalada; pulando lembrete.');
    return false;
  }
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, vapidPrivateKey);
  } catch (err) {
    console.log('Chave VAPID inválida; pulando lembrete:', err.message);
    return false;
  }
  for (const l of devidas) {
    const payload = JSON.stringify({
      title: `📚 Hora da lição: ${l.titulo}`,
      body: `${l.materia || 'Lição'} — ${l.descricao ? l.descricao.slice(0, 100) : 'Abre a página para ver.'} Toque em "Fiz" e envie a foto da lição feita.`,
      url: `${SITE_URL}licoes/`,
      tag: `licao-${l.id}`,
      licaoId: l.id,
      actions: [
        { action: 'fez', title: '✅ Fiz' },
        { action: 'depois', title: '⏰ Ainda não' },
      ],
    });
    try {
      await webpush.sendNotification(subscription, payload, { TTL: 3600, urgency: 'high' });
      console.log(`Lembrete de lição enviado: ${l.id} (${l.titulo})`);
    } catch (err) {
      console.log(`Falha ao enviar lembrete (${l.id}): ${(err.statusCode || '')} ${err.message}`.trim());
    }
  }
  return true;
}

// Envia push quando um serviço muda de status. Só dispara em mudança
// (atenção/fora do ar, ou volta ao normal), para não repetir a cada 15 min.
// Precisa dos segredos VAPID_PRIVATE_KEY e PUSH_SUBSCRIPTION; sem eles,
// apenas registra e segue (a atualização de status continua funcionando).
async function enviarPush(mudancas) {
  if (!mudancas || mudancas.length === 0) return;
  const subscriptionRaw = process.env.PUSH_SUBSCRIPTION;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
  if (!subscriptionRaw || !vapidPrivateKey) {
    console.log('Push não configurado (falta PUSH_SUBSCRIPTION ou VAPID_PRIVATE_KEY); pulando.');
    return;
  }
  let subscription;
  try {
    subscription = JSON.parse(subscriptionRaw);
  } catch {
    console.log('PUSH_SUBSCRIPTION inválido (não é JSON); pulando push.');
    return;
  }
  let webpush;
  try {
    // web-push 3.x expõe as funções em .default; a 4.x é ESM puro e só
    // tem exports nomeados. Aceita os dois formatos.
    const mod = await import('web-push');
    webpush = mod.default ?? mod;
  } catch {
    console.log('Biblioteca web-push não instalada; pulando push.');
    return;
  }
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, vapidPrivateKey);
  } catch (err) {
    console.log('Chave VAPID inválida; pulando push:', err.message);
    return;
  }
  for (const m of mudancas) {
    const piorou = m.de === 'green';
    const titulo = piorou
      ? (m.para === 'red' ? `🔴 ${m.nome} indisponível` : `🟡 ${m.nome} em atenção`)
      : `✅ ${m.nome} voltou ao normal`;
    const corpo = piorou
      ? `${m.nome} mudou de ${rotulo(m.de)} para ${rotulo(m.para)}. Veja o NOC Mobile.`
      : `${m.nome} voltou a operar normalmente.`;
    const payload = JSON.stringify({ title: titulo, body: corpo, url: SITE_URL, tag: `noc-${m.id}` });
    try {
      await webpush.sendNotification(subscription, payload, { TTL: 3600, urgency: piorou ? 'high' : 'normal' });
      console.log(`Push enviado: ${m.id} ${m.de} -> ${m.para}`);
    } catch (err) {
      console.log(`Falha ao enviar push (${m.id}): ${(err.statusCode || '')} ${err.message}`.trim());
    }
  }
}

async function main() {
  const atual = JSON.parse(readFileSync(STATUS_PATH, 'utf8'));
  const anterior = {};
  for (const s of atual.services) anterior[s.id] = s.status;

  const resultado = {};
  for (const [id, fn] of Object.entries(VERIFICADORES)) {
    try {
      const status = await fn();
      resultado[id] = status === null ? `${anterior[id]} (sem dado novo)` : status;
      if (status !== null) {
        const svc = atual.services.find((s) => s.id === id);
        if (svc) svc.status = status;
      }
    } catch (err) {
      resultado[id] = `${anterior[id]} (falha: ${err.message})`;
    }
  }

  const mudou = atual.services.some((s) => anterior[s.id] !== s.status);
  const mudancas = atual.services
    .filter((s) => anterior[s.id] !== undefined && anterior[s.id] !== s.status)
    .map((s) => ({ id: s.id, nome: s.nome, de: anterior[s.id], para: s.status }));
  if (mudou) {
    atual.updatedAt = agoraIso();
    atual.checkedAt = agoraIso();
    writeFileSync(STATUS_PATH, JSON.stringify(atual, null, 2) + '\n', 'utf8');
    console.log('status.json atualizado (houve mudança de status).');
  } else {
    console.log('Nenhuma mudança de status; status.json mantido.');
  }
  await enviarPush(mudancas);
  await verificarLicoes();
  for (const [id, r] of Object.entries(resultado)) {
    console.log(`- ${id}: ${r}`);
  }
}

main().catch((err) => {
  console.error('Falha geral do atualizador:', err);
  process.exitCode = 1;
});
