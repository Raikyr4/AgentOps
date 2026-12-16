// Gera o "Guia do AgentOps" em PDF a partir do docs/tour.md e dos prints em docs/images/tour.
// HTML próprio (capa, guia rápido, primeiros passos, sumário, capítulos) impresso pelo Edge headless.
// Uso: node scripts/gerar-guia.mjs (Windows, com o Microsoft Edge instalado). Sai em docs/guia-do-agentops.pdf.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const RAIZ = join(import.meta.dirname, '..').replace(/\\/g, '/');
const NM = `${RAIZ}/node_modules`;
const AQUI = join(tmpdir(), 'agentops-guia');
const SAIDA = `${RAIZ}/docs/guia-do-agentops.pdf`;
const VERSAO = JSON.parse(readFileSync(`${RAIZ}/package.json`, 'utf8')).version;

const imp = (p) => import(pathToFileURL(`${NM}/${p}`).href);
const { fromMarkdown } = await imp('mdast-util-from-markdown/index.js');
const { gfm } = await imp('micromark-extension-gfm/index.js');
const { gfmFromMarkdown } = await imp('mdast-util-gfm/index.js');

// ---------------------------------------------------------------- ícones (Lucide, ISC)
const icones = {};
async function icone(nome, tam = 22, cor = 'currentColor', traco = 1.75) {
  if (!icones[nome]) icones[nome] = (await imp(`lucide-react/dist/esm/icons/${nome}.mjs`)).__iconData.node;
  const filhos = icones[nome].map(([tag, at]) => `<${tag} ${Object.entries(at).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${tam}" height="${tam}" viewBox="0 0 24 24" fill="none" stroke="${cor}" stroke-width="${traco}" stroke-linecap="round" stroke-linejoin="round">${filhos}</svg>`;
}

// ---------------------------------------------------------------- markdown -> HTML
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');
const texto = (n) => (n.value ?? '') + (n.children ?? []).map(texto).join('');
const ancoras = new Map();

function inline(n) {
  switch (n.type) {
    case 'text': return esc(n.value);
    case 'strong': return `<strong>${n.children.map(inline).join('')}</strong>`;
    case 'emphasis': return `<em>${n.children.map(inline).join('')}</em>`;
    case 'delete': return `<s>${n.children.map(inline).join('')}</s>`;
    case 'inlineCode': return `<code>${esc(n.value)}</code>`;
    case 'break': return '<br>';
    case 'link': {
      const dentro = n.children.map(inline).join('');
      if (n.url.startsWith('#')) {
        const alvo = ancoras.get(decodeURIComponent(n.url.slice(1)));
        return alvo ? `<a href="#${alvo}">${dentro}</a>` : dentro;
      }
      return /^https?:/.test(n.url) ? `<a href="${esc(n.url)}">${dentro}</a>` : dentro;
    }
    case 'image': return figura(n);
    case 'html': return '';
    default: return n.children ? n.children.map(inline).join('') : esc(n.value ?? '');
  }
}

function figura(img) {
  const src = pathToFileURL(join(`${RAIZ}/docs`, img.url)).href;
  return `<figure><div class="moldura"><img src="${src}" alt="${esc(img.alt ?? '')}"></div><figcaption>${esc(img.alt ?? '')}</figcaption></figure>`;
}

function bloco(n) {
  switch (n.type) {
    case 'heading':
      if (n.depth >= 3) return `<h3>${n.children.map(inline).join('')}</h3>`;
      return `<h2>${n.children.map(inline).join('')}</h2>`;
    case 'paragraph':
      if (n.children.length === 1 && n.children[0].type === 'image') return figura(n.children[0]);
      return `<p>${n.children.map(inline).join('')}</p>`;
    case 'list': {
      const itens = n.children.map((li) => `<li>${li.children.map((c) => (c.type === 'paragraph' ? c.children.map(inline).join('') : bloco(c))).join(' ')}</li>`).join('');
      return n.ordered ? `<ol class="passos" style="counter-reset: passo ${(n.start ?? 1) - 1}">${itens}</ol>` : `<ul>${itens}</ul>`;
    }
    case 'blockquote': {
      const dentro = n.children.map(bloco).join('');
      const aviso = /Em desenvolvimento/i.test(texto(n));
      return `<aside class="nota ${aviso ? 'aviso' : ''}">${dentro}</aside>`;
    }
    case 'code': return `<pre><code>${esc(n.value)}</code></pre>`;
    case 'table': {
      const [cab, ...linhas] = n.children;
      const cel = (r, t) => r.children.map((c) => `<${t}>${c.children.map(inline).join('')}</${t}>`).join('');
      return `<table><thead><tr>${cel(cab, 'th')}</tr></thead><tbody>${linhas.map((r) => `<tr>${cel(r, 'td')}</tr>`).join('')}</tbody></table>`;
    }
    case 'thematicBreak': case 'html': return '';
    default: return n.children ? n.children.map(bloco).join('') : '';
  }
}

// ---------------------------------------------------------------- capítulos do tour
const md = readFileSync(`${RAIZ}/docs/tour.md`, 'utf8').replace(/\r\n/g, '\n');
const arvore = fromMarkdown(md, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
const caps = [];
for (const n of arvore.children) {
  if (n.type === 'heading' && n.depth === 2) caps.push({ titulo: texto(n).replace(/^\d+\.\s*/, ''), cru: texto(n), nos: [] });
  else if (caps.length) caps.at(-1).nos.push(n);
}
caps.forEach((c, i) => ancoras.set(slug(c.cru), `cap-${i + 1}`));

const META = {
  'Entrar': ['log-in', 'Sem cadastro e sem servidor: o AgentOps entra com o usuário da sua máquina.'],
  'Visão geral': ['layout-dashboard', 'O mapa da janela: onde fica cada coisa.'],
  'Pastas de agentes': ['folder-git-2', 'Cada agente, skill e workflow mora numa pasta que você escolhe, e vai junto com o Git.'],
  'Agentes': ['bot', 'Instruções, skills, motor e modelo num arquivo. E agentes que caçam e previnem bugs com os logs.'],
  'Skills': ['sparkles', 'Procedimentos reaproveitáveis que os agentes seguem.'],
  'Workflows': ['workflow', 'Um agente passa a vez para o outro, com condições simples e sem código.'],
  'Agenda': ['calendar-clock', 'Agentes e workflows rodando sozinhos nos horários escolhidos.'],
  'Conversas': ['messages-square', 'A aba Projetos: peça a um agente, a um workflow ou ao Claude Code e ao Codex direto.'],
  'Logs': ['activity', 'Erros do Kibana agrupados, analisados e prontos para virar correção.'],
  'Ambientes': ['server', 'Clientes, versões e servidores vistos nos logs, com aviso de deploy dividido.'],
  'Qualidade (SonarQube)': ['gauge', 'Quality gate, apontamentos e o risco combinado com os erros de produção.'],
  'Contas, permissão e uso': ['key-round', 'Logins do Claude Code e do Codex, GitHub, permissão da máquina e limites de uso.'],
  'Carregar': ['refresh-cw', 'Um clique e todo mundo está com a mesma versão dos agentes.'],
};

const capHtml = [];
for (const [i, c] of caps.entries()) {
  const [ic, lead] = META[c.titulo] ?? ['book-open', ''];
  capHtml.push(`
<section class="capitulo" id="cap-${i + 1}">
  <header class="cab">
    <div class="num">${String(i + 1).padStart(2, '0')}</div>
    <div class="tit"><h1>${esc(c.titulo)}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ''}</div>
    <div class="ic">${await icone(ic, 30, '#7c4dff')}</div>
  </header>
  ${c.nos.map(bloco).join('\n')}
</section>`);
}

// ---------------------------------------------------------------- páginas próprias
const logo = readFileSync(`${RAIZ}/resources/logo.svg`, 'utf8').replace(/<!--[\s\S]*?-->/, '').replace('width="1024" height="1024"', 'width="100%" height="100%"');
const img = (p) => pathToFileURL(`${RAIZ}/docs/images/${p}`).href;
const fonte = pathToFileURL(`${NM}/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2`).href;
const fonteExt = pathToFileURL(`${NM}/@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2`).href;

const recursos = [
  ['bot', 'Agentes versionados', 'Instruções, skills, motor (Claude Code ou Codex) e modelo num arquivo dentro da pasta que você escolher.'],
  ['workflow', 'Workflows', 'Um agente passa a vez para o outro: o back-end corrige, o QA valida. Um passo só roda se o anterior confirmar.'],
  ['calendar-clock', 'Agenda', 'Um agente ou workflow roda sozinho nos horários escolhidos, como uma caça a bugs toda manhã.'],
  ['activity', 'Logs de produção', 'Lê os erros do Kibana, agrupa por exceção e aponta erros novos, regressões e picos.'],
  ['server', 'Ambientes', 'Clientes, versões e servidores vistos nos logs, com aviso quando um ambiente fica em versões diferentes.'],
  ['gauge', 'Qualidade', 'Quality gate e apontamentos do SonarQube cruzados com os erros de produção (em desenvolvimento).'],
  ['folder-git-2', 'Compartilhado pelo Git', 'Carregar e Enviar: um git pull e o time inteiro está com a mesma versão dos agentes.'],
  ['shield-check', 'Seguro e local', 'Roda na sua máquina, com as suas contas. Senhas cifradas, logs mascarados e comandos sensíveis com aprovação.'],
];
const cards = (await Promise.all(recursos.map(async ([ic, t, d]) => `
  <div class="card"><div class="cic">${await icone(ic, 20, '#7c4dff')}</div><div><div class="h4">${esc(t)}</div><p>${esc(d)}</p></div></div>`))).join('');

const passos = [
  ['download', 'Instale', 'Descompacte o zip e rode o <code>AgentOps Setup.exe</code>. Ele instala só para o seu usuário, sem pedir administrador. O instalador não é assinado: se o Windows avisar, clique em <em>Mais informações</em> e depois em <em>Executar assim mesmo</em>.'],
  ['log-in', 'Entre', 'Use o usuário e a senha do Windows. O AgentOps pede ao próprio Windows para conferir e não guarda a senha. Marque <em>Lembrar neste computador</em> para abrir direto.'],
  ['key-round', 'Ligue as contas', 'Em <strong>Contas</strong>, adicione o Claude Code e/ou o Codex e faça o login oficial de cada um. O AgentOps nunca lê os tokens.'],
  ['bot', 'Crie o primeiro agente', 'Na aba <strong>Agentes</strong>, clique em <em>Novo agente</em>, escolha a pasta (a do projeto ou a do repositório da equipe), o motor e escreva as instruções.'],
  ['rocket', 'Ponha para trabalhar', 'Converse com ele na aba <strong>Projetos</strong>, monte um workflow ou agende. Se quiser, cadastre o Kibana em <strong>Logs</strong> e clique em <em>Montar o time</em>.'],
];
const passosHtml = (await Promise.all(passos.map(async ([ic, t, d], i) => `
  <li><div class="pn">${i + 1}</div><div class="pc"><div class="h4">${await icone(ic, 16, '#7c4dff')} ${t}</div><p>${d}</p></div></li>`))).join('');

const sumario = (await Promise.all(caps.map(async (c, i) => {
  const [ic, lead] = META[c.titulo] ?? ['book-open', ''];
  return `<a class="si" href="#cap-${i + 1}"><span class="sn">${String(i + 1).padStart(2, '0')}</span><span class="sic">${await icone(ic, 16, '#7c4dff')}</span><span class="st"><b>${esc(c.titulo)}</b><i>${esc(lead)}</i></span></a>`;
}))).join('');

const seguranca = [
  ['lock', 'Tudo local', 'Sem servidor próprio nem nuvem. O compartilhamento é pelo Git do time.'],
  ['shield-check', 'Segredos cifrados', 'Senha do Kibana, token do GitHub e do SonarQube ficam no cofre do sistema. Não voltam para a tela, não vão para log nem para os agentes.'],
  ['eye-off', 'Sem ler tokens', 'O AgentOps usa só o login oficial do Claude Code e do Codex, e nunca lê os tokens das contas.'],
  ['activity', 'Logs mascarados', 'CPF, CNPJ, PIS, e-mail, usuário, senhas e tokens saem mascarados antes de qualquer amostra ser guardada.'],
  ['triangle-exclamation-point', 'Comandos com aprovação', 'git push, abrir PR e outros prefixos escolhidos param e esperam você aprovar no chat. Dois minutos sem resposta viram negativa.'],
];
const segHtml = (await Promise.all(seguranca.map(async ([ic, t, d]) => `<div class="seg"><div class="cic">${await icone(ic, 18, '#7c4dff')}</div><div><div class="h4">${t}</div><p>${d}</p></div></div>`))).join('');

const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const hoje = new Date();
const data = `${meses[hoje.getMonth()]} de ${hoje.getFullYear()}`;

const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Guia do AgentOps</title>
<style>
@font-face { font-family: 'Inter'; src: url('${fonte}') format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'Inter'; src: url('${fonteExt}') format('woff2'); font-weight: 100 900; unicode-range: U+0100-024F, U+1E00-1EFF; }
:root { --roxo: #7c4dff; --roxo2: #6f3cf2; --rosa: #ff3d8b; --tinta: #17161c; --suave: #5f5b6b; --linha: #e7e4ef; --fundo: #f6f4fb; }
@page { size: A4; margin: 16mm 17mm 18mm 17mm;
  @bottom-left { content: "Guia do AgentOps  ·  versão ${VERSAO}"; font-family: Inter, 'Segoe UI', sans-serif; font-size: 7.5pt; color: #8b8698; vertical-align: top; padding-top: 5mm; }
  @bottom-right { content: counter(page) " / " counter(pages); font-family: Inter, 'Segoe UI', sans-serif; font-size: 7.5pt; color: #8b8698; vertical-align: top; padding-top: 5mm; }
}
@page capa { margin: 0; @bottom-left { content: none; } @bottom-right { content: none; } }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: 'Inter', 'Segoe UI', sans-serif; color: var(--tinta); font-size: 10.2pt; line-height: 1.55; font-feature-settings: 'cv11', 'ss01'; }
a { color: var(--roxo2); text-decoration: none; }
code { font-family: 'Cascadia Mono', Consolas, monospace; font-size: 0.86em; background: #f0edf8; border: 1px solid #e4dff3; border-radius: 4px; padding: 0 4px; color: #3b2a7a; }
pre { background: #17161d; color: #ece9f5; border-radius: 10px; padding: 10px 14px; font-size: 8.6pt; line-height: 1.5; break-inside: avoid; }
pre code { background: none; border: 0; color: inherit; padding: 0; }
strong { font-weight: 650; }

/* capa */
.capa { page: capa; position: relative; width: 210mm; height: 297mm; overflow: hidden; color: #fff; break-after: page;
  background: radial-gradient(120mm 90mm at 85% 8%, #7c4dff66, transparent 70%), radial-gradient(110mm 110mm at 0% 100%, #ff3d8b33, transparent 70%), #0d0c12; }
.capa .topo { position: absolute; left: 20mm; top: 22mm; display: flex; align-items: center; gap: 5mm; }
.capa .logo { width: 17mm; height: 17mm; }
.capa .marca { font-size: 15pt; font-weight: 650; letter-spacing: 0.01em; }
.capa .titulo { position: absolute; left: 20mm; top: 62mm; margin: 0; font-size: 46pt; line-height: 1.02; font-weight: 750; letter-spacing: -0.03em; }
.capa .titulo span { color: #b99dff; }
.capa .sub { position: absolute; left: 20mm; top: 112mm; width: 150mm; margin: 0; font-size: 13.5pt; line-height: 1.45; color: #cfc9e2; }
.capa .tags { position: absolute; left: 20mm; top: 140mm; display: flex; gap: 2.5mm; flex-wrap: wrap; width: 170mm; }
.capa .tags span { border: 1px solid #ffffff2e; background: #ffffff0d; border-radius: 99px; padding: 1.4mm 3.6mm; font-size: 9pt; color: #e6e1f5; }
.capa .heroi { position: absolute; left: 20mm; top: 156mm; width: 190mm; border-radius: 4mm; overflow: hidden; box-shadow: 0 0 0 1px #ffffff26, 0 20mm 40mm #000a; }
.capa .heroi img { width: 100%; display: block; }
.capa .rodape { position: absolute; left: 20mm; bottom: 12mm; font-size: 8.5pt; color: #9c96b3; }

/* páginas de abertura */
.pagina { break-after: page; }
.olho { font-size: 8.5pt; letter-spacing: 0.14em; text-transform: uppercase; color: var(--roxo); font-weight: 650; margin: 0 0 2mm; }
.pagina h2.grande { font-size: 25pt; line-height: 1.1; letter-spacing: -0.02em; margin: 0 0 4mm; }
.intro { font-size: 11.2pt; color: var(--suave); margin: 0 0 8mm; max-width: 160mm; }
.cards { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
.card { display: flex; gap: 3.5mm; border: 1px solid var(--linha); border-radius: 3.5mm; padding: 4.2mm; background: #fff; break-inside: avoid; }
.card .h4, .seg .h4 { font-weight: 650;  margin: 0 0 1mm; font-size: 10.6pt; }
.card p, .seg p { margin: 0; color: var(--suave); font-size: 9.3pt; line-height: 1.45; }
.cic { flex: none; width: 9mm; height: 9mm; border-radius: 2.6mm; background: #efe9ff; display: flex; align-items: center; justify-content: center; }
.faixa { margin-top: 8mm; border-radius: 4mm; padding: 5mm 6mm; background: linear-gradient(120deg, #1a1530, #2a1d55); color: #ece8fb; display: flex; gap: 5mm; align-items: center; }
.faixa b { color: #fff; }
.faixa p { margin: 0; font-size: 9.8pt; }
.timeline { list-style: none; margin: 2mm 0 0; padding: 0; }
.timeline li { display: flex; gap: 5mm; position: relative; padding-bottom: 6mm; break-inside: avoid; }
.timeline li:not(:last-child)::after { content: ''; position: absolute; left: 4.4mm; top: 10mm; bottom: 0; width: 0.5mm; background: linear-gradient(#c8b6ff, #efe9ff); }
.pn { flex: none; width: 9mm; height: 9mm; border-radius: 99px; background: var(--roxo); color: #fff; font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: 11pt; box-shadow: 0 0 0 1.2mm #efe9ff; }
.pc .h4 { font-weight: 650;  margin: 1.2mm 0 1mm; font-size: 12pt; display: flex; align-items: center; gap: 2mm; }
.pc p { margin: 0; color: var(--suave); }
.leitura { margin-top: 4mm; display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
.leitura div { border-radius: 3.5mm; background: var(--fundo); padding: 4mm 4.5mm; font-size: 9.4pt; color: var(--suave); }
.leitura b { color: var(--tinta); display: block; margin-bottom: 1mm; font-size: 10pt; }
.bolinha { display: inline-flex; width: 4.6mm; height: 4.6mm; border-radius: 99px; background: var(--rosa); color: #fff; font-size: 7.5pt; font-weight: 700; align-items: center; justify-content: center; vertical-align: -0.6mm; box-shadow: 0 0 0 0.5mm #fff, 0 0 0 0.9mm #ffd0e2; }
.sumario { display: grid; gap: 1.6mm; margin-top: 0; }
.si { display: flex; align-items: center; gap: 4mm; padding: 1.9mm 4mm; border-radius: 3mm; border: 1px solid var(--linha); color: var(--tinta); break-inside: avoid; }
.sn { font-weight: 750; color: #c3b4f3; font-size: 13pt; width: 9mm; font-variant-numeric: tabular-nums; }
.sic { width: 8mm; height: 8mm; border-radius: 2.4mm; background: #efe9ff; display: flex; align-items: center; justify-content: center; flex: none; }
.st { display: flex; flex-direction: column; }
.st b { font-size: 10.8pt; }
.st i { font-style: normal; color: var(--suave); font-size: 8.4pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 140mm; }

/* capítulos */
.capitulo { break-before: page; }
.cab { display: flex; align-items: center; gap: 5mm; padding: 6mm 6mm; border-radius: 4.5mm; margin-bottom: 6mm;
  background: radial-gradient(70mm 40mm at 100% 0%, #7c4dff22, transparent 70%), var(--fundo); border: 1px solid #ebe6f8; }
.cab .num { font-size: 30pt; font-weight: 800; line-height: 1; color: transparent; -webkit-text-stroke: 1.2px var(--roxo); letter-spacing: -0.02em; }
.cab h1 { margin: 0; font-size: 21pt; line-height: 1.12; letter-spacing: -0.02em; }
.cab .lead { margin: 1.2mm 0 0; color: var(--suave); font-size: 10.4pt; }
.cab .tit { flex: 1; }
.cab .ic { width: 15mm; height: 15mm; border-radius: 4mm; background: #fff; display: flex; align-items: center; justify-content: center; box-shadow: 0 1mm 3mm #7c4dff1f; flex: none; }
h3 { font-size: 13pt; margin: 7mm 0 2.5mm; letter-spacing: -0.01em; break-after: avoid; display: flex; align-items: center; gap: 2.5mm; }
h3::before { content: ''; width: 1.2mm; height: 5mm; border-radius: 1mm; background: linear-gradient(var(--roxo), var(--rosa)); }
p { margin: 0 0 2.6mm; }
p:has(+ table), p:has(+ ol), p:has(+ ul), p:has(+ pre) { break-after: avoid; }
figure { margin: 1mm 0 4mm; break-inside: avoid; }
.moldura { border-radius: 3mm; overflow: hidden; box-shadow: 0 0 0 1px #d9d4e6, 0 2mm 6mm #2a1d5522; background: #111; }
.moldura img { width: 100%; display: block; }
figcaption { margin-top: 1.8mm; font-size: 8.4pt; color: #8b8698; text-align: center; }
ol.passos { list-style: none; padding: 0; margin: 0 0 3mm; }
ol.passos > li { counter-increment: passo; position: relative; padding-left: 8.5mm; margin-bottom: 2.2mm; break-inside: avoid; }
ol.passos > li::before { content: counter(passo); position: absolute; left: 0; top: 0.3mm; width: 5.4mm; height: 5.4mm; border-radius: 99px; background: var(--rosa); color: #fff;
  font-size: 7.8pt; font-weight: 700; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 0.6mm #fff, 0 0 0 1mm #ffd0e2; }
ul { padding-left: 5mm; margin: 0 0 3mm; }
ul > li { margin-bottom: 1.6mm; }
ul > li::marker { color: var(--roxo); }
li ul { margin-top: 1.4mm; }
.nota { border-radius: 3mm; background: #f3efff; border: 1px solid #e2d9ff; padding: 3.5mm 4.5mm; margin: 0 0 4mm; color: #3c3352; break-inside: avoid; }
.nota p:last-child { margin: 0; }
.nota.aviso { background: #fff7e8; border-color: #ffe2a8; color: #5a4313; }
table { width: 100%; border-collapse: collapse; margin: 0 0 4mm; font-size: 9pt; }
th, td { text-align: left; padding: 2mm 2.5mm; border-bottom: 1px solid var(--linha); vertical-align: top; }
th { background: var(--fundo); }

/* fecho */
.segs { display: grid; gap: 3.5mm; }
.seg { display: flex; gap: 3.5mm; border: 1px solid var(--linha); border-radius: 3.5mm; padding: 4mm; break-inside: avoid; }
.fecho { margin-top: 10mm; border-radius: 5mm; padding: 8mm; color: #fff; text-align: center;
  background: radial-gradient(80mm 50mm at 50% 0%, #7c4dff88, transparent 70%), #0d0c12; break-inside: avoid; }
.fecho .logo { width: 14mm; height: 14mm; margin: 0 auto 3mm; }
.fecho h3 { justify-content: center; margin: 0 0 2mm; font-size: 15pt; }
.fecho h3::before { display: none; }
.fecho p { margin: 0; color: #cfc9e2; }
</style></head><body>

<section class="capa">
  <div class="topo"><div class="logo">${logo}</div><div class="marca">Agent<span style="color:#a585ff">Ops</span></div></div>
  <div class="titulo">Guia do <br><span>AgentOps</span></div>
  <p class="sub">Agentes de IA versionados no Git, workflows, agenda, logs de produção e qualidade de código, num app que roda na sua máquina.</p>
  <div class="tags"><span>Claude Code</span><span>Codex</span><span>Workflows</span><span>Agenda</span><span>Kibana</span><span>Ambientes</span><span>SonarQube</span></div>
  <div class="heroi"><img src="${img('workflow.png')}" alt=""></div>
  <div class="rodape">Versão ${VERSAO} · ${data} · Todos os prints usam dados fictícios</div>
</section>

<section class="pagina">
  <p class="olho">Bem-vindo</p>
  <h2 class="grande">O AgentOps em um minuto</h2>
  <p class="intro">Um app desktop para o time trabalhar com agentes de IA como trabalha com código: cada agente é um arquivo, versionado no Git, rodando pelos CLIs oficiais do Claude Code e do Codex, com as contas de cada dev.</p>
  <div class="cards">${cards}</div>
  <div class="faixa">${await icone('lightbulb', 26, '#ffd36b')}<p><b>A ideia central:</b> o agente que resolveu um problema uma vez vira arquivo. Um <b>Carregar</b> depois, o time inteiro tem o mesmo agente, com as mesmas instruções e skills.</p></div>
</section>

<section class="pagina">
  <p class="olho">Começando</p>
  <h2 class="grande">Primeiros passos</h2>
  <p class="intro">Do instalador ao primeiro agente trabalhando, em cinco passos.</p>
  <ol class="timeline">${passosHtml}</ol>
  <div class="leitura">
    <div><b>Como ler os prints <span class="bolinha">1</span> <span class="bolinha">2</span> <span class="bolinha">3</span></b>Cada print tem marcações numeradas em rosa. A lista logo abaixo dele explica cada número, na mesma ordem.</div>
    <div><b>Dados fictícios</b>Os prints usam uma equipe, projetos e clientes inventados (Ana Dev, <code>vendas-api</code>, Doceria Pão, Acme). Nada ali é de um cliente real.</div>
  </div>
</section>

<section class="pagina">
  <p class="olho">Sumário</p>
  <h2 class="grande">O que tem neste guia</h2>
  <p class="intro">Os capítulos seguem as abas do app, de cima para baixo: primeiro agentes, skills e workflows, depois as conversas, os logs e a qualidade.</p>
  <div class="sumario">${sumario}</div>
</section>

${capHtml.join('\n')}

<section class="capitulo" id="seguranca">
  <header class="cab">
    <div class="num">${String(caps.length + 1).padStart(2, '0')}</div>
    <div class="tit"><h1>Segurança e privacidade</h1><p class="lead">O que o AgentOps faz, e o que ele nunca faz, com as suas contas e os seus dados.</p></div>
    <div class="ic">${await icone('shield-check', 30, '#7c4dff')}</div>
  </header>
  <div class="segs">${segHtml}</div>
  <div class="fecho">
    <div class="logo">${logo}</div>
    <h3>Dúvidas?</h3>
    <p>A aba <b>Ajuda</b> do app tem o passo a passo e as dúvidas frequentes. O tour completo fica em <code style="background:#ffffff14;border-color:#ffffff26;color:#e9e3ff">docs/tour.md</code> no repositório.</p>
  </div>
</section>

</body></html>`;

mkdirSync(AQUI, { recursive: true });
const arqHtml = join(AQUI, 'guia.html');
writeFileSync(arqHtml, html);

// ---------------------------------------------------------------- impressão pelo Edge
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const perfil = join(AQUI, 'edge-perfil');
try { rmSync(perfil, { recursive: true, force: true }); } catch { /* preso por um Edge anterior */ }
const PORTA = 9341;
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORTA}`, `--user-data-dir=${perfil}`, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
let alvo;
for (let i = 0; i < 60 && !alvo; i++) {
  await dormir(250);
  try { alvo = (await (await fetch(`http://127.0.0.1:${PORTA}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* subindo */ }
}
const ws = new WebSocket(alvo.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pend = new Map();
ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cmd('Page.enable');
await cmd('Page.navigate', { url: pathToFileURL(arqHtml).href });
for (let i = 0; i < 80; i++) {
  await dormir(250);
  const r = await cmd('Runtime.evaluate', { expression: `document.readyState === 'complete' && [...document.images].every((im) => im.complete && im.naturalWidth > 0) && document.fonts.status === 'loaded'`, returnByValue: true });
  if (r.result?.result?.value) break;
}
const falhas = await cmd('Runtime.evaluate', { expression: `[...document.images].filter((im) => !im.naturalWidth).map((im) => im.src).join(' | ')`, returnByValue: true });
if (falhas.result?.result?.value) console.log('imagens sem carregar:', falhas.result.result.value);
const pdf = await cmd('Page.printToPDF', {
  printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false,
  generateDocumentOutline: true, generateTaggedPDF: true,
});
if (!pdf.result?.data) { console.log('falhou', JSON.stringify(pdf.error ?? pdf).slice(0, 400)); process.exit(1); }
writeFileSync(SAIDA, Buffer.from(pdf.result.data, 'base64'));
ws.close();
try { execFileSync('taskkill', ['/T', '/F', '/PID', String(edge.pid)], { stdio: 'ignore' }); } catch { /* já saiu */ }
console.log('ok', SAIDA, caps.length, 'capítulos');
