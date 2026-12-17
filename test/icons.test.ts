import { test } from 'node:test';
import assert from 'node:assert/strict';
import dynamicIconImports from 'lucide-react/dynamicIconImports';
import {
  clientIconKey, clientInitials, CURATED_ICONS, emptyIconPrefs, ICON_GROUPS, normalizeName, resolveErrorIcon, SEVERITIES, SEVERITY_DEFAULT_ICON,
} from '../src/shared/icons.ts';
import { checkIconName, checkImageDataUrl, ICON_LIMITS, MAX_IMAGE_BYTES, normalizePrefs, withClientIcon, withErrorIcon } from '../src/core/icons.ts';
import { CATEGORIAS, CATEGORY_INFO } from '../src/shared/category.ts';

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const dataUrl = (tipo: string, bytes: Buffer) => `data:${tipo};base64,${bytes.toString('base64')}`;
const jpeg = (tamanho = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(tamanho - 4, 1)]);
const webp = (tamanho = 64) => Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x38, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(tamanho - 16, 2)]);
const png = (tamanho = 64) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(tamanho - 8, 3)]);

test('conjunto curado: nomes únicos, todos existem na biblioteca de ícones e cobrem os grupos', () => {
  const nomes = CURATED_ICONS.map((i) => i.nome);
  assert.equal(new Set(nomes).size, nomes.length, 'nome repetido');
  assert.ok(nomes.length >= 40 && nomes.length <= 72, `${nomes.length} ícones`);
  const existentes = new Set(Object.keys(dynamicIconImports));
  for (const n of nomes) assert.ok(existentes.has(n), `ícone inexistente: ${n}`);
  for (const g of ICON_GROUPS) assert.ok(CURATED_ICONS.some((i) => i.grupo === g), `grupo vazio: ${g}`);
  for (const s of SEVERITIES) assert.equal(checkIconName(SEVERITY_DEFAULT_ICON[s]), undefined, s);
  for (const c of CATEGORIAS) if (CATEGORY_INFO[c].icone) assert.equal(checkIconName(CATEGORY_INFO[c].icone), undefined, c);
});

test('checkIconName aceita só nomes do conjunto', () => {
  assert.equal(checkIconName('bug'), undefined);
  assert.equal(checkIconName('building-2'), undefined);
  assert.match(checkIconName('rocket') ?? '', /não está na lista/);
  assert.ok(checkIconName(''));
  assert.ok(checkIconName(42));
  assert.ok(checkIconName(undefined));
});

test('checkImageDataUrl aceita PNG, JPEG e WebP de verdade', () => {
  assert.equal(checkImageDataUrl(PNG_1PX), undefined);
  assert.equal(checkImageDataUrl(dataUrl('image/png', png())), undefined);
  assert.equal(checkImageDataUrl(dataUrl('image/jpeg', jpeg())), undefined);
  assert.equal(checkImageDataUrl(dataUrl('image/webp', webp())), undefined);
  assert.equal(checkImageDataUrl(dataUrl('image/png', png(MAX_IMAGE_BYTES))), undefined, 'no limite');
});

test('checkImageDataUrl recusa SVG, outros tipos, conteúdo trocado, base64 ruim e imagem grande', () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.match(checkImageDataUrl(dataUrl('image/svg+xml', svg)) ?? '', /SVG/);
  assert.match(checkImageDataUrl(dataUrl('image/gif', Buffer.from('GIF89a......'))) ?? '', /PNG, JPEG ou WebP/);
  assert.match(checkImageDataUrl(dataUrl('text/html', Buffer.from('<p>oi</p>'))) ?? '', /PNG, JPEG ou WebP/);
  // tipo declarado não bate com o conteúdo
  assert.match(checkImageDataUrl(dataUrl('image/png', jpeg())) ?? '', /PNG/);
  assert.match(checkImageDataUrl(dataUrl('image/webp', png())) ?? '', /WebP/);
  assert.match(checkImageDataUrl(dataUrl('image/jpeg', svg)) ?? '', /JPEG/);
  // grande demais (decodificada e antes de decodificar)
  assert.match(checkImageDataUrl(dataUrl('image/png', png(MAX_IMAGE_BYTES + 1))) ?? '', /200 KB/);
  assert.match(checkImageDataUrl(dataUrl('image/png', png(3 * MAX_IMAGE_BYTES))) ?? '', /200 KB/);
  // formato
  assert.ok(checkImageDataUrl('data:image/png,abc'), 'sem base64');
  assert.ok(checkImageDataUrl('data:image/png;base64,***='), 'base64 inválido');
  assert.ok(checkImageDataUrl('data:image/png;base64,abc'), 'tamanho fora de múltiplo de 4');
  assert.ok(checkImageDataUrl('data:image/png;base64,'), 'vazio');
  assert.ok(checkImageDataUrl('https://exemplo.com/logo.png'), 'URL externa');
  assert.ok(checkImageDataUrl(null));
});

test('normalizePrefs tira o que não vale e respeita os limites', () => {
  assert.deepEqual(normalizePrefs(undefined), emptyIconPrefs());
  assert.deepEqual(normalizePrefs('lixo'), emptyIconPrefs());
  assert.deepEqual(normalizePrefs([1, 2]), emptyIconPrefs());
  const bruto = JSON.parse(JSON.stringify({
    erros: { abc: 'bug', ruim: 'rocket', vazio: '', '  ': 'bug', x: 7 },
    tipos: { 'System.NullReferenceException': 'circle-alert', [`${'t'.repeat(ICON_LIMITS.chave + 1)}`]: 'bug' },
    clientes: {
      'n:acme': { icone: 'store' },
      'n:aurora': { imagem: PNG_1PX },
      'n:ambos': { icone: 'store', imagem: PNG_1PX },
      'n:svg': { imagem: dataUrl('image/svg+xml', Buffer.from('<svg/>')) },
      'n:nada': {},
      'n:texto': 'store',
    },
  }));
  // JSON.parse cria "__proto__" como chave própria: não pode virar protótipo nem entrar na lista
  const comProto = { ...bruto, erros: { ...bruto.erros, ...JSON.parse('{"__proto__": "bug", "constructor": "bug"}') } };
  const p = normalizePrefs(comProto);
  assert.deepEqual(p.erros, { abc: 'bug' });
  assert.equal(Object.getPrototypeOf(p.erros), Object.prototype);
  assert.deepEqual(p.tipos, { 'System.NullReferenceException': 'circle-alert' });
  assert.deepEqual(p.clientes, { 'n:acme': { icone: 'store' }, 'n:aurora': { imagem: PNG_1PX }, 'n:ambos': { imagem: PNG_1PX } });

  const muitos = Object.fromEntries(Array.from({ length: ICON_LIMITS.erros + 10 }, (_, i) => [`a${i}`, 'bug']));
  const limitado = normalizePrefs({ erros: muitos });
  assert.equal(Object.keys(limitado.erros).length, ICON_LIMITS.erros);
  assert.equal(limitado.erros.a0, 'bug');
});

test('ícone de erro: por assinatura, por tipo e volta ao padrão', () => {
  let p = emptyIconPrefs();
  p = withErrorIcon(p, { assinatura: 'sig1' }, 'database');
  p = withErrorIcon(p, { tipo: 'TimeoutException' }, 'timer');
  assert.deepEqual(p.erros, { sig1: 'database' });
  assert.deepEqual(p.tipos, { TimeoutException: 'timer' });
  assert.deepEqual(resolveErrorIcon(p, { assinatura: 'sig1', tipo: 'TimeoutException', severidade: 'baixa' }), { nome: 'database', origem: 'assinatura' });
  assert.deepEqual(resolveErrorIcon(p, { assinatura: 'sig2', tipo: 'TimeoutException', severidade: 'baixa' }), { nome: 'timer', origem: 'tipo' });
  assert.deepEqual(resolveErrorIcon(p, { assinatura: 'sig2', tipo: 'Outra', severidade: 'critica' }), { nome: 'octagon-x', origem: 'severidade' });
  assert.deepEqual(resolveErrorIcon(null, {}), { nome: SEVERITY_DEFAULT_ICON.media, origem: 'severidade' });
  // chave que existe no protótipo não confunde a resolução
  assert.equal(resolveErrorIcon(p, { assinatura: 'constructor', tipo: 'toString', severidade: 'alta' }).origem, 'severidade');

  p = withErrorIcon(p, { assinatura: 'sig1' }, null);
  assert.deepEqual(p.erros, {});
  assert.throws(() => withErrorIcon(p, { assinatura: 'a', tipo: 'b' }, 'bug'), /um dos três/);
  assert.throws(() => withErrorIcon(p, {}, 'bug'), /um dos três/);
  assert.throws(() => withErrorIcon(p, null, 'bug'), /um dos três/);
  assert.throws(() => withErrorIcon(p, { assinatura: 'a' }, 'rocket'), /não está na lista/);
  assert.throws(() => withErrorIcon(p, { tipo: '__proto__' }, 'bug'), /inválido/);
});

test('ícone de erro pela categoria: padrão da categoria, escolha para a categoria, e o mais específico vence', () => {
  let p = emptyIconPrefs();
  assert.deepEqual(resolveErrorIcon(p, { assinatura: 's', tipo: 'SqlException', categoria: 'banco', severidade: 'alta' }), { nome: 'database', origem: 'padrao-categoria' });
  // sem categoria reconhecida, segue a severidade
  assert.deepEqual(resolveErrorIcon(p, { categoria: 'outros', severidade: 'critica' }), { nome: 'octagon-x', origem: 'severidade' });
  assert.deepEqual(resolveErrorIcon(p, { categoria: 'inventada', severidade: 'baixa' }), { nome: 'info', origem: 'severidade' });
  p = withErrorIcon(p, { categoria: 'banco' }, 'database-zap');
  assert.deepEqual(p.categorias, { banco: 'database-zap' });
  assert.deepEqual(resolveErrorIcon(p, { tipo: 'SqlException', categoria: 'banco' }), { nome: 'database-zap', origem: 'categoria' });
  p = withErrorIcon(p, { tipo: 'SqlException' }, 'table');
  assert.equal(resolveErrorIcon(p, { tipo: 'SqlException', categoria: 'banco' }).nome, 'table');
  assert.throws(() => withErrorIcon(p, { categoria: 'outros' }, 'bug'), /não tem ícone próprio/);
  assert.throws(() => withErrorIcon(p, { categoria: 'inventada' }, 'bug'), /não tem ícone próprio/);
  // o que estiver gravado só fica com categorias que existem
  assert.deepEqual(normalizePrefs({ categorias: { banco: 'timer', outros: 'bug', inventada: 'bug', rede: 'rocket' } }).categorias, { banco: 'timer' });
  p = withErrorIcon(p, { categoria: 'banco' }, null);
  assert.deepEqual(p.categorias, {});
});

test('ícone de cliente: ícone ou imagem, um dos dois, e remover', () => {
  let p = emptyIconPrefs();
  p = withClientIcon(p, 'n:acme', { icone: 'store' });
  p = withClientIcon(p, 'n:aurora', { imagem: PNG_1PX });
  assert.deepEqual(p.clientes, { 'n:acme': { icone: 'store' }, 'n:aurora': { imagem: PNG_1PX } });
  // trocar a imagem por um ícone substitui a escolha
  p = withClientIcon(p, 'n:aurora', { icone: 'pill' });
  assert.deepEqual(p.clientes['n:aurora'], { icone: 'pill' });
  p = withClientIcon(p, 'n:acme', null);
  assert.deepEqual(Object.keys(p.clientes), ['n:aurora']);
  assert.throws(() => withClientIcon(p, 'n:x', { icone: 'store', imagem: PNG_1PX }), /um dos dois/);
  assert.throws(() => withClientIcon(p, 'n:x', {}), /um dos dois/);
  assert.throws(() => withClientIcon(p, 'n:x', { imagem: dataUrl('image/svg+xml', Buffer.from('<svg/>')) }), /SVG/);
  assert.throws(() => withClientIcon(p, 'n:x', { icone: 'rocket' }), /não está na lista/);
  assert.throws(() => withClientIcon(p, '', { icone: 'store' }), /Cliente inválido/);
  // a entrada não é alterada
  const antes = emptyIconPrefs();
  withClientIcon(antes, 'n:acme', { icone: 'store' });
  assert.deepEqual(antes, emptyIconPrefs());
});

test('iniciais do cliente', () => {
  assert.equal(clientInitials('Lojas Aurora S.A.'), 'LA');
  assert.equal(clientInitials('Banco do Bairro'), 'BB');
  assert.equal(clientInitials('Acme'), 'AC');
  assert.equal(clientInitials('Acme S.A.'), 'AC');
  assert.equal(clientInitials("D'Avila Comércio"), 'DC');
  assert.equal(clientInitials('Ótica São João Ltda'), 'OS');
  assert.equal(clientInitials('AURORA - tenant 2'), 'AT');
  assert.equal(clientInitials('Casa e Construção'), 'CC');
  assert.equal(clientInitials('12'), '12');
  assert.equal(clientInitials('de'), 'DE');
  assert.equal(clientInitials('  '), '?');
  assert.equal(clientInitials(undefined), '?');
});

test('chave do ícone do cliente: pelo nome normalizado, senão pela chave da linha', () => {
  assert.equal(normalizeName('  Acme   S.A. '), 'acme sa');
  assert.equal(normalizeName('Drogaria São-Paulo'), 'drogaria sao paulo');
  assert.equal(clientIconKey({ chave: 'ACM\n#1', nome: 'Acme S.A.' }), clientIconKey({ chave: 'acme-prd\n#1', nome: 'ACME SA' }));
  assert.equal(clientIconKey({ chave: 'ACM\n#1', nome: 'Ótica' }), 'n:otica');
  assert.equal(clientIconKey({ chave: 'ACM\n#7' }), 'k:ACM\n#7');
  assert.equal(clientIconKey({ chave: 'ACM\n#7', nome: '...' }), 'k:ACM\n#7');
});
