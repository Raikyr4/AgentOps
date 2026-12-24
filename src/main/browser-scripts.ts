// Scripts que o navegador embutido roda nas páginas, num mundo isolado (o JavaScript da página não
// vê nem altera estas funções). Ficam como texto: o empacotador não pode mexer em código que roda na página.
// Cada um é uma expressão que devolve um valor (ou uma Promise) serializável.

const arg = (v: unknown) => JSON.stringify(v);

/** Ajudantes comuns: texto limpo, nome acessível e descrição curta de um elemento. */
const PRELUDE = String.raw`
const __txt = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const __nome = (el) => {
  const aria = el.getAttribute && el.getAttribute('aria-label');
  if (aria && __txt(aria)) return __txt(aria);
  const lb = el.getAttribute && el.getAttribute('aria-labelledby');
  if (lb) {
    const t = lb.split(/\s+/).map((id) => { const x = document.getElementById(id); return x ? x.innerText : ''; }).join(' ');
    if (__txt(t)) return __txt(t);
  }
  if (el.labels && el.labels.length) {
    const t = Array.from(el.labels).map((l) => l.innerText).join(' ');
    if (__txt(t)) return __txt(t);
  }
  const tag = el.tagName;
  if ((tag === 'INPUT' || tag === 'TEXTAREA') && el.getAttribute('placeholder')) return __txt(el.getAttribute('placeholder'));
  if (tag !== 'SELECT' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
    const it = __txt(el.innerText);
    if (it) return it;
  }
  const img = el.querySelector && el.querySelector('img[alt]');
  return __txt(el.getAttribute('title') || el.getAttribute('alt') || (img && img.getAttribute('alt')) || el.getAttribute('name') || (tag === 'INPUT' && /^(button|submit|reset)$/i.test(el.type) ? el.value : '') || '');
};
const __papel = (el) => {
  const r = el.getAttribute('role');
  const t = el.tagName;
  const ty = String(el.getAttribute('type') || '').toLowerCase();
  const roles = { button: 'botão', link: 'link', tab: 'aba', menuitem: 'item de menu', menuitemcheckbox: 'item de menu', menuitemradio: 'item de menu',
    checkbox: 'caixa de seleção', radio: 'opção', option: 'opção', combobox: 'lista', listbox: 'lista', textbox: 'campo', searchbox: 'campo de busca', switch: 'chave', treeitem: 'item' };
  if (r && roles[r]) return roles[r];
  if (t === 'A') return 'link';
  if (t === 'BUTTON' || (t === 'INPUT' && ['button', 'submit', 'reset', 'image'].includes(ty))) return 'botão';
  if (t === 'INPUT') return ty === 'checkbox' ? 'caixa de seleção' : ty === 'radio' ? 'opção' : ty === 'password' ? 'campo de senha' : ty === 'search' ? 'campo de busca' : ty === 'file' ? 'arquivo' : 'campo';
  if (t === 'TEXTAREA') return 'campo de texto';
  if (t === 'SELECT') return 'lista';
  if (t === 'SUMMARY') return 'expandir';
  if (el.isContentEditable) return 'texto editável';
  return r || 'clicável';
};
const __desc = (el) => { const n = __nome(el).slice(0, 60); return __papel(el) + (n ? ' ' + JSON.stringify(n) : ''); };
const __ref = (ref) => document.querySelector('[data-agentops-ref="' + ref + '"]');
const __sumiu = (ref) => 'A ref ' + ref + ' não existe mais nesta página (ela mudou). Rode elementos de novo.';
`;

const wrap = (body: string) => `(() => {${PRELUDE}\n${body}\n})()`;

/** Texto visível da página e dos quadros do mesmo site. */
export const readText = () => wrap(String.raw`
const limpa = (t) => t.replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
let texto = document.body ? document.body.innerText : '';
for (const f of Array.from(document.querySelectorAll('iframe'))) {
  try {
    const d = f.contentDocument;
    const t = d && d.body ? d.body.innerText.trim() : '';
    if (t) texto += '\n\n[quadro]\n' + t;
  } catch (e) { /* quadro de outro site */ }
}
return { url: location.href, titulo: document.title, texto: limpa(texto).slice(0, 500000) };
`);

/** Elementos clicáveis visíveis, cada um com uma ref estável (atributo data-agentops-ref). */
export const listElements = () => wrap(String.raw`
const SEL = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=checkbox],[role=radio],[role=option],[role=combobox],[role=textbox],[role=switch],[role=searchbox],[role=treeitem],[contenteditable=""],[contenteditable="true"],[onclick],[tabindex]:not([tabindex="-1"])';
const raiz = document.documentElement;
let n = Number(raiz.getAttribute('data-agentops-n') || '0');
const vw = innerWidth, vh = innerHeight;
const linhas = [];
let total = 0;
for (const el of Array.from(document.querySelectorAll(SEL))) {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) continue;
  const cs = getComputedStyle(el);
  if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
  if (el.closest('[aria-hidden="true"]')) continue;
  total++;
  if (linhas.length >= 600) continue;
  let ref = el.getAttribute('data-agentops-ref');
  if (!ref) { ref = 'e' + (++n); el.setAttribute('data-agentops-ref', ref); }
  const partes = ['[' + ref + ']', __papel(el)];
  const nome = __nome(el).slice(0, 100);
  if (nome) partes.push(JSON.stringify(nome));
  const t = el.tagName;
  const ty = String(el.type || '').toLowerCase();
  if ((t === 'INPUT' || t === 'TEXTAREA') && !['button', 'submit', 'reset', 'checkbox', 'radio', 'image', 'file'].includes(ty)) {
    if (ty === 'password') { if (el.value) partes.push('(preenchido)'); }
    else if (el.value) partes.push('valor=' + JSON.stringify(String(el.value).slice(0, 80)));
  }
  if (t === 'SELECT') {
    const o = el.options[el.selectedIndex];
    if (o) partes.push('escolhido=' + JSON.stringify(__txt(o.text).slice(0, 60)));
    partes.push('(' + el.options.length + ' opções)');
  }
  if (el.checked === true || el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true') partes.push('(marcado)');
  if (el.getAttribute('aria-expanded') === 'true') partes.push('(aberto)');
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') partes.push('(desativado)');
  if (t === 'A') {
    const h = el.getAttribute('href') || '';
    if (h && !/^javascript:/i.test(h) && h !== '#') partes.push('-> ' + h.slice(0, 120));
  }
  if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) partes.push('(fora da tela)');
  linhas.push(partes.join(' '));
}
raiz.setAttribute('data-agentops-n', String(n));
return { url: location.href, titulo: document.title, linhas, total };
`);

/** Rola o elemento até o meio da tela e devolve o ponto para clicar (ou por que não dá). */
export const clickTarget = (ref: string) => wrap(String.raw`
const ref = ${arg(ref)};
const el = __ref(ref);
if (!el) return { erro: __sumiu(ref) };
el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
const r = el.getBoundingClientRect();
if (r.width < 1 || r.height < 1) return { erro: 'O elemento ' + ref + ' não está visível.' };
const x = Math.round(Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 2));
const y = Math.round(Math.min(Math.max(r.top + Math.min(r.height / 2, 20), 1), innerHeight - 2));
const topo = document.elementFromPoint(x, y);
const desc = __desc(el);
if (topo && topo !== el && !el.contains(topo) && !topo.contains(el)) {
  return { erro: desc + ' está coberto por ' + __desc(topo) + ' (um aviso, menu ou janela?). Feche o que está por cima ou clique com x e y da captura.' };
}
return { x, y, desc };
`);

/** O que há num ponto da página. */
export const describePoint = (x: number, y: number) => wrap(String.raw`
const el = document.elementFromPoint(${arg(x)}, ${arg(y)});
return el ? __desc(el) : 'um ponto vazio';
`);

/** Foca o campo (ref ou o que já tem foco) e posiciona o cursor: no fim, ou com tudo selecionado para trocar. */
export const focusField = (ref: string | undefined, limpar: boolean) => wrap(String.raw`
const ref = ${arg(ref ?? null)};
const el = ref ? __ref(ref) : document.activeElement;
if (!el || el === document.body || el === document.documentElement) return { erro: ref ? __sumiu(ref) : 'Nenhum campo com foco. Informe ref (veja elementos).' };
if (el.tagName === 'INPUT' && String(el.type).toLowerCase() === 'password') return { senha: true };
const campo = (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|image|file|range|color)$/i.test(el.type)) || el.tagName === 'TEXTAREA';
if (!campo && !el.isContentEditable) return { erro: __desc(el) + ' não é um campo de texto.' };
el.scrollIntoView({ block: 'center', behavior: 'instant' });
el.focus();
const sel = getSelection();
if (${arg(limpar)}) {
  if (campo) el.select(); else { sel.selectAllChildren(el); }
} else if (campo) {
  const n = String(el.value || '').length;
  try { el.setSelectionRange(n, n); } catch (e) { /* tipo sem seleção (email, number) */ }
} else { sel.selectAllChildren(el); sel.collapseToEnd(); }
return { desc: __desc(el), campo };
`);

/** Confere se o texto entrou no campo; se não entrou, põe pelo valor (com os eventos que os frameworks escutam). */
export const ensureTyped = (ref: string | undefined, texto: string, limpar: boolean) => wrap(String.raw`
const ref = ${arg(ref ?? null)};
const texto = ${arg(texto)};
const el = ref ? __ref(ref) : document.activeElement;
if (!el) return { ok: false };
const campo = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
const atual = campo ? String(el.value || '') : String(el.innerText || '');
const amostra = texto.slice(0, 40).replace(/\s+/g, ' ').trim();
if (!amostra || atual.replace(/\s+/g, ' ').includes(amostra)) return { ok: true };
if (campo) {
  const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, 'value').set;
  set.call(el, ${arg(limpar)} ? texto : atual + texto);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
} else {
  el.focus();
  document.execCommand('insertText', false, texto);
}
return { ok: true, plano: true };
`);

/** Escolhe a opção de um select pelo texto ou pelo valor. */
export const chooseOption = (ref: string, opcao: string) => wrap(String.raw`
const ref = ${arg(ref)};
const el = __ref(ref);
if (!el) return { erro: __sumiu(ref) };
if (el.tagName !== 'SELECT') return { erro: __desc(el) + ' não é uma lista de seleção. Clique nela e depois na opção (elementos e clicar).' };
const alvo = ${arg(opcao)}.trim().toLowerCase();
const ops = Array.from(el.options);
const o = ops.find((x) => __txt(x.text).toLowerCase() === alvo || String(x.value).toLowerCase() === alvo) || ops.find((x) => __txt(x.text).toLowerCase().includes(alvo));
if (!o) return { erro: 'Opção não encontrada. Opções: ' + ops.slice(0, 40).map((x) => JSON.stringify(__txt(x.text))).join(', ') };
el.focus();
el.value = o.value;
el.dispatchEvent(new Event('input', { bubbles: true }));
el.dispatchEvent(new Event('change', { bubbles: true }));
return { ok: 'Escolheu ' + JSON.stringify(__txt(o.text)) + ' em ' + __desc(el) + '.' };
`);

/** Rola a área sob o elemento (ou a página, ou a maior área rolável) e diz quanto andou. */
export const scrollBy = (ref: string | undefined, telas: number, sinal: 1 | -1) => wrap(String.raw`
const ref = ${arg(ref ?? null)};
let cx = innerWidth / 2, cy = innerHeight / 2, alvo = null;
if (ref) {
  alvo = __ref(ref);
  if (!alvo) return { erro: __sumiu(ref) };
  const r = alvo.getBoundingClientRect();
  cx = r.left + r.width / 2; cy = r.top + r.height / 2;
}
const doc = document.scrollingElement || document.documentElement;
const rolavel = (e) => {
  if (!e || e === document.body || e === document.documentElement) return false;
  const cs = getComputedStyle(e);
  return /(auto|scroll|overlay)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 4;
};
let e = alvo || document.elementFromPoint(cx, cy);
while (e && !rolavel(e)) e = e.parentElement;
let el = e || doc;
if (!e && doc.scrollHeight <= innerHeight + 4) {
  let melhor = null, area = 0;
  for (const c of Array.from(document.querySelectorAll('*'))) {
    if (!rolavel(c)) continue;
    const r = c.getBoundingClientRect();
    if (r.width * r.height > area) { area = r.width * r.height; melhor = c; }
  }
  if (melhor) el = melhor;
}
const altura = el === doc ? innerHeight : el.clientHeight;
const antes = el.scrollTop;
el.scrollBy({ top: Math.round(altura * 0.85 * ${arg(telas)}) * ${arg(sinal)}, behavior: 'instant' });
const max = Math.max(0, el.scrollHeight - altura);
return { antes: Math.round(antes), depois: Math.round(el.scrollTop), max: Math.round(max) };
`);

/** GET com os cookies do site (mesma origem da aba). */
export const fetchGet = (url: string) => `(async () => {
  try {
    const r = await fetch(${arg(url)}, { credentials: 'include', headers: { accept: 'application/json, text/plain, */*' } });
    const corpo = await r.text();
    return { status: r.status, tipo: r.headers.get('content-type') || '', corpo: corpo.slice(0, 3000000) };
  } catch (e) {
    return { erro: String((e && e.message) || e) };
  }
})()`;

/**
 * POST de consulta (corpo JSON ou NDJSON) com a sessão da página. `kbn-xsrf` é exigido pelo Kibana e ignorado
 * pelos outros. Quem decide se o endereço pode é a lista de consultas liberadas (src/core/browser/tools.ts).
 */
export const fetchPost = (url: string, corpo: string, tipo: string) => `(async () => {
  try {
    const r = await fetch(${arg(url)}, {
      method: 'POST', credentials: 'include', body: ${arg(corpo)},
      headers: { 'content-type': ${arg(tipo)}, accept: 'application/json, text/plain, */*', 'kbn-xsrf': 'true' },
    });
    const corpo = await r.text();
    return { status: r.status, tipo: r.headers.get('content-type') || '', corpo: corpo.slice(0, 3000000) };
  } catch (e) {
    return { erro: String((e && e.message) || e) };
  }
})()`;

/** O texto aparece na página? */
export const hasText = (texto: string) => `(() => (document.body ? document.body.innerText : '').toLowerCase().includes(${arg(texto.toLowerCase())}))()`;

/** Largura da área visível (px da página), para a captura casar com as coordenadas de clique. */
export const viewportWidth = () => 'innerWidth';
