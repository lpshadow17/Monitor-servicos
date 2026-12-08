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

const FONTES = {
  gcp: 'https://status.cloud.google.com/incidents.json',
  aws: 'https://status.aws.amazon.com/rss/all.rss',
  nice: 'https://status.us.expert.nicecxone.com/api/v2/summary.json',
  oracle: 'https://ocistatus.oraclecloud.com/api/v2/status.json',
  citrix: 'https://status.cloud.com/api/incidents',
};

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
  if (mudou) {
    atual.updatedAt = agoraIso();
    atual.checkedAt = agoraIso();
    writeFileSync(STATUS_PATH, JSON.stringify(atual, null, 2) + '\n', 'utf8');
    console.log('status.json atualizado (houve mudança de status).');
  } else {
    console.log('Nenhuma mudança de status; status.json mantido.');
  }
  for (const [id, r] of Object.entries(resultado)) {
    console.log(`- ${id}: ${r}`);
  }
}

main().catch((err) => {
  console.error('Falha geral do atualizador (status.json mantido):', err.message);
  process.exit(0);
});
