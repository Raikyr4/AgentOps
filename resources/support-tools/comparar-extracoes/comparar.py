"""Lê e compara extrações de banco devolvidas em planilha (.xlsx, .ods ou .csv).

Uso (só biblioteca padrão; nunca conecta em banco):
  python -I comparar.py ler <arquivo> [--saida <pasta>]
  python -I comparar.py comparar <producao> <simulacao> [--chave [ABA:]COL[,COL]]... [--ignorar COL[,COL]]
         [--previstas COL[,COL]] [--depara <arquivo>] [--linha-cabecalho N] --saida <pasta>

ler       lista as abas, colunas e contagens, avisa se a planilha foi cortada e, com --saida, grava um CSV por aba.
comparar  casa as abas pelo nome e os registros pela chave, e separa: igual, só diferença prevista, DIFERENTE,
          falta na simulação e a mais na simulação. Grava resumo.md e diferencas.csv.
Código de saída do comparar: 0 sem diferença real, 1 com diferença, 2 em erro de uso ou de leitura.
"""
import argparse
import csv
import io
import os
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation

NS_X = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
NS_R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
T_ODS = '{urn:oasis:names:tc:opendocument:xmlns:table:1.0}'
P_ODS = '{urn:oasis:names:tc:opendocument:xmlns:text:1.0}p'
LIMITE_EXCEL = 32767  # caracteres por célula


class Falha(Exception):
    """Erro para mostrar a quem usa, sem stack."""


# ---------------------------------------------------------------- leitura
def _col(ref):
    n = 0
    for ch in re.match(r'[A-Z]+', ref).group(0):
        n = n * 26 + ord(ch) - 64
    return n - 1


def abas_xlsx(caminho):
    z = zipfile.ZipFile(caminho)
    textos = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for si in ET.fromstring(z.read('xl/sharedStrings.xml')).iter(NS_X + 'si'):
            textos.append(''.join(t.text or '' for t in si.iter(NS_X + 't')))
    rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
    for sh in ET.fromstring(z.read('xl/workbook.xml')).iter(NS_X + 'sheet'):
        alvo = rels[sh.get(NS_R + 'id')].lstrip('/')
        alvo = alvo if alvo.startswith('xl/') else 'xl/' + alvo
        linhas = []
        for row in ET.fromstring(z.read(alvo)).iter(NS_X + 'row'):
            vals = {}
            for i, c in enumerate(row.iter(NS_X + 'c')):
                t, v = c.get('t'), c.find(NS_X + 'v')
                if t == 's' and v is not None:
                    txt = textos[int(v.text)]
                elif t == 'inlineStr':
                    txt = ''.join(x.text or '' for x in c.iter(NS_X + 't'))
                else:
                    txt = v.text if v is not None and v.text is not None else ''
                vals[_col(c.get('r')) if c.get('r') else i] = txt
            if any(vals.values()):
                linhas.append([vals.get(i, '') for i in range(max(vals) + 1)])
        yield sh.get('name'), linhas


def abas_ods(caminho):
    raiz = ET.fromstring(zipfile.ZipFile(caminho).read('content.xml'))
    for tb in raiz.iter(T_ODS + 'table'):
        linhas = []
        for tr in tb.iter(T_ODS + 'table-row'):
            lin = []
            for tc in tr:
                if tc.tag not in (T_ODS + 'table-cell', T_ODS + 'covered-table-cell'):
                    continue
                txt = '\n'.join(''.join(p.itertext()) for p in tc.findall(P_ODS))
                rep = int(tc.get(T_ODS + 'number-columns-repeated', '1'))
                lin.extend([txt] * (rep if txt or rep < 1000 else 0))
            while lin and lin[-1] == '':
                lin.pop()
            if lin:
                rep = int(tr.get(T_ODS + 'number-rows-repeated', '1'))
                linhas.extend([lin] * rep)
        yield tb.get(T_ODS + 'name'), linhas


def abas_csv(caminho):
    with open(caminho, 'rb') as f:
        bruto = f.read()
    try:
        texto = bruto.decode('utf-16' if bruto[:2] in (b'\xff\xfe', b'\xfe\xff') else 'utf-8-sig')
    except UnicodeDecodeError:
        texto = bruto.decode('cp1252', 'replace')
    primeira = texto.split('\n', 1)[0]
    separador = max(';\t,|', key=primeira.count)
    linhas = [l for l in csv.reader(io.StringIO(texto, newline=''), delimiter=separador) if any(l)]
    # Um CSV só tem uma aba: nome fixo, para casar arquivos de nomes diferentes.
    yield 'dados', linhas


def abas_de(caminho, linha_cabecalho=1):
    """{aba: (colunas, [registro, ...])}."""
    ext = os.path.splitext(caminho)[1].lower()
    leitor = {'.xlsx': abas_xlsx, '.xlsm': abas_xlsx, '.ods': abas_ods, '.csv': abas_csv, '.txt': abas_csv}.get(ext)
    if not leitor:
        raise Falha('Formato %s não é lido aqui: use .xlsx, .ods ou .csv.' % (ext or 'sem extensão'))
    csv.field_size_limit(2 ** 31 - 1)
    try:
        brutas = list(leitor(caminho))
    except FileNotFoundError:
        raise Falha('Arquivo não encontrado: %s' % caminho)
    except (zipfile.BadZipFile, KeyError, ET.ParseError) as e:
        raise Falha('Não consegui ler %s: %s' % (caminho, e))
    saida = {}
    for nome, linhas in brutas:
        if len(linhas) < linha_cabecalho:
            continue
        cab = [c.strip() or 'coluna_%d' % (i + 1) for i, c in enumerate(linhas[linha_cabecalho - 1])]
        repetidas = [c for c, n in Counter(cab).items() if n > 1]
        if repetidas:
            raise Falha('Aba "%s": coluna repetida no cabeçalho (%s). Dê um apelido a cada uma no SELECT.' % (nome, ', '.join(repetidas)))
        registros = []
        for l in linhas[linha_cabecalho:]:
            if len(l) > len(cab):
                raise Falha('Aba "%s": linha com mais células (%d) que o cabeçalho (%d). Se o cabeçalho não é a linha %d, '
                            'use --linha-cabecalho.' % (nome, len(l), len(cab), linha_cabecalho))
            registros.append({c: (l[i] if i < len(l) else '') for i, c in enumerate(cab)})
        saida[nome] = (cab, registros)
    return saida


def alertas(abas):
    for nome, (_, registros) in abas.items():
        cortada = sum(1 for r in registros for v in r.values() if len(v) >= LIMITE_EXCEL)
        if cortada:
            yield 'Aba "%s": %d célula(s) no limite do Excel (%d caracteres): o texto pode ter sido cortado.' % (nome, cortada, LIMITE_EXCEL)
        if any(re.search(r'\bTRUNCAD[OA]\b|\bTRUNCATED\b', v) for r in registros for v in r.values()):
            yield 'Aba "%s": há um aviso de resultado TRUNCADO. Peça a extração de novo, com um período menor.' % nome
        if len(registros) in (1000, 5000, 10000, 50000, 65535, 100000, 1048575):
            yield 'Aba "%s": exatamente %d linhas. Confirme com quem extraiu que não é o limite da ferramenta.' % (nome, len(registros))


# ---------------------------------------------------------------- comparação
def normal(v):
    """Só a forma muda (1.0 e 1, data com hora zerada, GUID em maiúsculas); o valor, nunca. Zero à esquerda conta."""
    v = (v or '').strip()
    if v.upper() == 'NULL':
        return ''
    if re.fullmatch(r'\{?[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}\}?', v):
        return v.strip('{}').upper()
    m = re.fullmatch(r'(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?)?', v)
    if m:
        hora = '%s:%s' % (m.group(2) or '00:00', m.group(3) or '00')
        fracao = (m.group(4) or '').rstrip('0')
        return m.group(1) + ('' if hora == '00:00:00' and not fracao else ' ' + hora + ('.' + fracao if fracao else ''))
    if re.fullmatch(r'-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d{1,3})?', v):
        try:
            d = Decimal(v)
            return '0' if d == 0 else format(d.normalize(), 'f')
        except InvalidOperation:
            pass
    return v


def lista(valores):
    return [c.strip() for v in valores or [] for c in v.split(',') if c.strip()]


def achar_coluna(nome, cab):
    return next((c for c in cab if c.lower() == nome.lower()), None)


def chaves_por_aba(valores, abas):
    """--chave Id vale para todas as abas que têm a coluna; --chave Aba:Col,Col só para aquela."""
    geral, por_aba = None, {}
    for v in valores or []:
        aba, dois_pontos, cols = v.partition(':')
        nome = next((a for a in abas if a.lower() == aba.strip().lower()), None) if dois_pontos else None
        if dois_pontos and not nome:
            raise Falha('--chave %s: não há aba "%s" nos dois arquivos.' % (v, aba))
        if nome:
            por_aba[nome] = lista([cols])
        else:
            geral = lista([v])
    return geral, por_aba


def ler_depara(caminho):
    """Primeira coluna = valor em produção; segunda = valor na simulação."""
    if not caminho:
        return {}
    mapa = {}
    for cab, registros in abas_de(caminho).values():
        if len(cab) < 2:
            raise Falha('O de-para precisa de duas colunas: valor em produção e valor na simulação.')
        for r in registros:
            de, para = normal(r[cab[0]]), normal(r[cab[1]])
            if de and mapa.setdefault(de, para) != para:
                raise Falha('De-para com dois destinos para "%s".' % de)
    return mapa


def indexar(registros, colunas, mapa):
    grupos = defaultdict(list)
    for r in registros:
        grupos[tuple(mapa.get(normal(r.get(c, '')), normal(r.get(c, ''))) for c in colunas)].append(r)
    return grupos


def comparar_aba(nome, prod, simu, chave, ignorar, previstas, mapa):
    cab_p, reg_p = prod
    cab_s, reg_s = simu
    par = {c: achar_coluna(c, cab_s) for c in cab_p}
    reg_s = [{**{c: r.get(s, '') for c, s in par.items() if s}, **{c: v for c, v in r.items() if c not in par.values()}} for r in reg_s]
    comuns = [c for c in cab_p if par[c] and c.lower() not in ignorar]
    if not comuns:
        raise Falha('Aba "%s": nenhuma coluna em comum para comparar.' % nome)
    t = {'aba': nome, 'producao': len(reg_p), 'simulacao': len(reg_s), 'igual': 0, 'prevista': 0, 'diferente': 0,
         'falta': 0, 'amais': 0, 'chave': ', '.join(chave) if chave else 'linha inteira', 'avisos': []}
    so_p = [c for c in cab_p if not par[c] and c.lower() not in ignorar]
    so_s = [c for c in cab_s if c not in par.values() and c.lower() not in ignorar]
    if so_p:
        t['avisos'].append('Colunas só em produção, não comparadas: %s.' % ', '.join(so_p))
    if so_s:
        t['avisos'].append('Colunas só na simulação, não comparadas: %s.' % ', '.join(so_s))
    ip, is_ = indexar(reg_p, chave or comuns, mapa), indexar(reg_s, chave or comuns, {})
    if chave:
        rep = sum(1 for g in (ip, is_) for v in g.values() if len(v) > 1)
        if rep:
            t['avisos'].append('%d chave(s) repetida(s): esses registros foram casados na ordem do arquivo. Use uma chave única.' % rep)
    detalhes = []
    for k in list(ip) + [k for k in is_ if k not in ip]:
        lp, ls = ip.get(k, []), is_.get(k, [])
        rotulo = ' | '.join(k)[:200]
        for p, s in zip(lp, ls):
            reais, prev = [], []
            for c in comuns:
                vp, vs = normal(p.get(c, '')), normal(s.get(c, ''))
                # fora da chave, o de-para é só uma possibilidade: um 1 de quantidade não é o id 1
                if vs not in (vp, mapa.get(vp, vp)):
                    (prev if c.lower() in previstas else reais).append((c, p.get(c, ''), s.get(c, '')))
            sit = 'diferente' if reais else 'prevista' if prev else 'igual'
            t[sit] += 1
            detalhes += [(nome, rotulo, 'DIFERENTE', *d) for d in reais] + [(nome, rotulo, 'prevista', *d) for d in prev]
        for _ in lp[len(ls):]:
            t['falta'] += 1
            detalhes.append((nome, rotulo, 'falta na simulação', '', '', ''))
        for _ in ls[len(lp):]:
            t['amais'] += 1
            detalhes.append((nome, rotulo, 'a mais na simulação', '', '', ''))
    return t, detalhes


def cmd_ler(a):
    abas = abas_de(a.arquivo, a.linha_cabecalho)
    if not abas:
        raise Falha('Nenhuma aba com dados.')
    for nome, (cab, registros) in abas.items():
        print('%s: %d registro(s), %d coluna(s)' % (nome, len(registros), len(cab)))
        for c in cab:
            valores = [normal(r[c]) for r in registros]
            cheios = [v for v in valores if v]
            print('  - %s: %d preenchido(s), %d distinto(s)' % (c, len(cheios), len(set(cheios))))
    for aviso in alertas(abas):
        print('AVISO: ' + aviso)
    if a.saida:
        os.makedirs(a.saida, exist_ok=True)
        usados = set()
        for nome, (cab, registros) in abas.items():
            base = re.sub(r'[^\w-]+', '_', nome).strip('_') or 'aba'
            arq = base
            while arq.lower() in usados:
                arq = '%s_%d' % (base, len(usados) + 1)
            usados.add(arq.lower())
            with open(os.path.join(a.saida, arq + '.csv'), 'w', encoding='utf-8-sig', newline='') as f:
                w = csv.writer(f, delimiter=';')
                w.writerow(cab)
                w.writerows([r[c] for c in cab] for r in registros)
        print('CSV por aba em: ' + a.saida)
    return 0


def cmd_comparar(a):
    prod, simu = abas_de(a.producao, a.linha_cabecalho), abas_de(a.simulacao, a.linha_cabecalho)
    pares = [(n, next((s for s in simu if s.lower() == n.lower()), None)) for n in prod]
    if len(prod) == 1 and len(simu) == 1:
        pares = [(next(iter(prod)), next(iter(simu)))]
    casadas = [(n, s) for n, s in pares if s]
    if not casadas:
        raise Falha('Nenhuma aba com o mesmo nome nos dois arquivos. Produção: %s. Simulação: %s.' % (', '.join(prod), ', '.join(simu)))
    geral, por_aba = chaves_por_aba(a.chave, [n for n, _ in casadas])
    ignorar, previstas = ({c.lower() for c in lista(v)} for v in (a.ignorar, a.previstas))
    mapa = ler_depara(a.depara)
    avisos = ['Produção - ' + x for x in alertas(prod)] + ['Simulação - ' + x for x in alertas(simu)]
    faltam = [n for n, s in pares if not s]
    sobram = [s for s in simu if s not in [x for _, x in casadas]]
    avisos += ['Aba "%s" não existe na simulação: não comparada.' % n for n in faltam]
    avisos += ['Aba "%s" só existe na simulação: não comparada.' % n for n in sobram]
    resumo, detalhes = [], []
    for n, s in casadas:
        chave = por_aba.get(n) or geral
        if chave:
            reais = [(achar_coluna(c, prod[n][0]), achar_coluna(c, simu[s][0])) for c in chave]
            if all(p and q for p, q in reais):
                chave = [p for p, _ in reais]
            elif n in por_aba or len(casadas) == 1:
                raise Falha('Aba "%s": a chave %s não existe nos dois arquivos.' % (n, ', '.join(chave)))
            else:
                avisos.append('Aba "%s" sem a chave %s: comparada pela linha inteira.' % (n, ', '.join(chave)))
                chave = None
        t, d = comparar_aba(n, prod[n], simu[s], chave, ignorar, previstas, mapa)
        resumo.append(t)
        detalhes += d
        avisos += ['Aba "%s": %s' % (n, x) for x in t['avisos']]
    ruins = sum(t['diferente'] + t['falta'] + t['amais'] for t in resumo)
    veredito = ('IGUAL: nenhuma diferença fora das previstas' if not ruins else 'DIFERENTE: %d registro(s) com diferença real' % ruins)
    if faltam:
        veredito += ' nas abas comparadas (%d aba(s) de produção ficaram de fora)' % len(faltam)
    linhas = ['# Produção x simulação', '', '**%s.**' % veredito, '',
              '| Aba | Chave | Produção | Simulação | Iguais | Só prevista | Diferentes | Faltam | A mais |',
              '| --- | --- | --- | --- | --- | --- | --- | --- | --- |']
    linhas += ['| %s | %s | %d | %d | %d | %d | %d | %d | %d |' % (t['aba'], t['chave'], t['producao'], t['simulacao'], t['igual'],
               t['prevista'], t['diferente'], t['falta'], t['amais']) for t in resumo]
    colunas = Counter((d[0], d[3]) for d in detalhes if d[2] == 'DIFERENTE')
    if colunas:
        linhas += ['', '## Colunas que mais diferem', ''] + ['- %s.%s: %d' % (x[0], x[1], q) for x, q in colunas.most_common(20)]
    if avisos:
        linhas += ['', '## Avisos', ''] + ['- ' + x for x in avisos]
    linhas += ['', 'Detalhe por registro e coluna: diferencas.csv.', '']
    os.makedirs(a.saida, exist_ok=True)
    with open(os.path.join(a.saida, 'resumo.md'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(linhas))
    with open(os.path.join(a.saida, 'diferencas.csv'), 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f, delimiter=';')
        w.writerow(['aba', 'chave', 'situacao', 'coluna', 'producao', 'simulacao'])
        w.writerows(detalhes)
    print('\n'.join(linhas))
    print('Gravado em: ' + a.saida)
    return 1 if ruins or faltam else 0


def main():
    for fluxo in (sys.stdout, sys.stderr):
        if hasattr(fluxo, 'reconfigure'):
            fluxo.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = ap.add_subparsers(dest='cmd', required=True)
    x = s.add_parser('ler')
    x.add_argument('arquivo')
    x.add_argument('--saida')
    x.set_defaults(f=cmd_ler)
    y = s.add_parser('comparar')
    y.add_argument('producao')
    y.add_argument('simulacao')
    y.add_argument('--chave', action='append')
    y.add_argument('--ignorar', action='append')
    y.add_argument('--previstas', action='append')
    y.add_argument('--depara')
    y.add_argument('--saida', required=True)
    y.set_defaults(f=cmd_comparar)
    for p in (x, y):
        p.add_argument('--linha-cabecalho', type=int, default=1)
    a = ap.parse_args()
    if a.linha_cabecalho < 1:
        ap.error('--linha-cabecalho começa em 1')
    try:
        sys.exit(a.f(a))
    except Falha as e:
        print('ERRO: %s' % e, file=sys.stderr)
        sys.exit(2)


if __name__ == '__main__':
    main()
