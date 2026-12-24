"""Verificador de scripts T-SQL de suporte.

Uso:  python -I verificar_sql.py <arquivo.sql> [<arquivo2.sql> ...] [--base <nome>] [--esquema <pasta>]

Confere as regras de SQL da equipe antes de entregar o script ao DBA
(a ferramenta do DBA roda o arquivo inteiro como um lote: 1 erro derruba todas as seções).

ERRO (não entregar):
  - GO, LIMIT, NVL, ROWNUM, '::', ILIKE, DATE_TRUNC
  - subconsulta/EXISTS ou agregação dentro de COUNT/SUM/MAX/MIN/AVG
  - variável DECLARE repetida
  - LEITURA com INSERT/UPDATE/DELETE/MERGE/TRUNCATE/DROP/ALTER/CREATE (inclusive em @tabela/#temp)
  - EXECUÇÃO sem: Cliente, Ambiente e Justificativa no cabeçalho, backup BKP_, BEGIN TRAN, COMMIT, ROLLBACK,
    @@ROWCOUNT, RAISERROR ou THROW; ou com "PREENCHER"
  - script sem rótulo LEITURA / EXECUÇÃO / EXTRAÇÃO no cabeçalho
AVISO (conferir):
  - SQL dinâmico (EXEC) em LEITURA
  - #temp com nome genérico (usar prefixo exclusivo, ex.: #S1_<nome>)
  - coluna TEXT/NTEXT (as de "colunas_texto" no config.json) em LEFT/RIGHT/SUBSTRING/UPPER/LOWER sem CAST
  - tabela ou coluna (alias.Coluna) que não aparece nos scripts de banco do repositório (palavra inteira)

Configuração: config.json, ao lado deste arquivo.
  bases          {"<nome>": ["pasta com os scripts de banco", ...]}, relativas à raiz do repositório
  prefixos       prefixos das tabelas do sistema (ex.: ["VND_"]); vazio = confere todas as tabelas
  colunas_texto  colunas TEXT/NTEXT que pedem CAST
A base sai de --base, senão do cabeçalho do script ("Base: <nome>"), senão é a primeira do config.json.
--esquema <pasta> (ou a variável VERIFICAR_SQL_ESQUEMA) vale no lugar das pastas do config.json.
Saída: lista de ERRO/AVISO com linha; código de saída 1 se houver ERRO.
"""
import argparse
import json
import os
import re
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))


def carregar_config():
    try:
        with open(os.path.join(AQUI, 'config.json'), encoding='utf-8-sig') as f:
            c = json.load(f)
    except FileNotFoundError:
        c = {}
    except ValueError as e:
        sys.exit('config.json inválido: %s' % e)
    return {'bases': c.get('bases') or {}, 'prefixos': [p.upper() for p in c.get('prefixos') or []],
            'colunas_texto': c.get('colunas_texto') or []}


def achar_pasta(pasta):
    """Pasta relativa: procurada a partir da pasta atual e das que ficam acima dela."""
    if os.path.isabs(pasta):
        return pasta if os.path.isdir(pasta) else None
    d = os.getcwd()
    while True:
        c = os.path.join(d, pasta)
        if os.path.isdir(c):
            return c
        acima = os.path.dirname(d)
        if acima == d:
            return None
        d = acima


CONFIG = carregar_config()
TEMP_GENERICO = re.compile(r'^#{1,2}([A-Z]{1,3}\d?|TMP\w*|TEMP\w*|T\d*|AUX\w*|DADOS|BASE|RES\w*)$', re.I)
AGREG = re.compile(r'\b(COUNT|SUM|MAX|MIN|AVG|COUNT_BIG|STRING_AGG)\s*\(', re.I)
PALAVRAS_SQL = set('''SELECT FROM WHERE AND OR NOT NULL IS IN AS ON JOIN LEFT RIGHT INNER OUTER FULL CROSS APPLY GROUP BY ORDER HAVING
TOP DISTINCT CASE WHEN THEN ELSE END UNION ALL EXISTS INTO DECLARE SET BEGIN COMMIT ROLLBACK TRAN TRANSACTION WITH NOLOCK
VARCHAR NVARCHAR INT BIGINT DATETIME DATE UNIQUEIDENTIFIER DECIMAL NUMERIC CHAR BIT FLOAT MAX COUNT SUM MIN AVG CAST CONVERT
ISNULL COALESCE DATEADD DATEDIFF DATEPART GETDATE OVER PARTITION ROW_NUMBER RANK DESC ASC LIKE BETWEEN RETURN RAISERROR PRINT
IF WHILE OUTPUT VALUES TABLE ROWCOUNT UPPER LOWER LTRIM RTRIM LEN CHARINDEX SUBSTRING REPLACE YEAR MONTH DAY TEXT NTEXT'''.split())


def limpar(sql):
    """Remove comentários e literais de string preservando as quebras de linha (para manter o número da linha)."""
    sem_bloco = re.sub(r'/\*.*?\*/', lambda m: '\n' * m.group(0).count('\n'), sql, flags=re.S)
    sem_linha = re.sub(r'--[^\n]*', '', sem_bloco)
    return re.sub(r"N?'(?:[^']|'')*'", lambda m: "''" + '\n' * m.group(0).count('\n'), sem_linha)


def linha_de(texto, pos):
    return texto.count('\n', 0, pos) + 1


def conteudo_parenteses(texto, abre):
    nivel = 0
    for i in range(abre, len(texto)):
        if texto[i] == '(':
            nivel += 1
        elif texto[i] == ')':
            nivel -= 1
            if nivel == 0:
                return texto[abre + 1:i]
    return texto[abre + 1:]


CONFIRMADAS = os.path.join(AQUI, 'colunas_confirmadas.txt')


def confirmadas():
    """Tabelas/colunas que existem no banco real mas não nos scripts do repositório.
    Uma por linha: NOME  # tabela, chamado e data em que o resultado do DBA confirmou."""
    try:
        with open(CONFIRMADAS, encoding='utf-8') as f:
            return {l.split('#')[0].strip().upper() for l in f if l.split('#')[0].strip()}
    except OSError:
        return set()


def indice_palavras(pastas):
    palavras = set(confirmadas())
    for pasta in pastas:
        for raiz, _, arqs in os.walk(pasta):
            for a in arqs:
                if a.lower().endswith('.sql'):
                    try:
                        with open(os.path.join(raiz, a), encoding='utf-8', errors='ignore') as f:
                            palavras.update(w.upper() for w in re.findall(r'[A-Za-z_][A-Za-z0-9_]{2,}', f.read()))
                    except OSError:
                        pass
    return palavras


def escolher_base(bruto, base_forcada, esquema):
    """(nome da base, pastas dos scripts que existem, pastas pedidas)."""
    bases = CONFIG['bases']
    nome = base_forcada
    if nome and bases and nome not in bases:
        sys.exit('Base "%s" não está no config.json. Bases: %s' % (nome, ', '.join(bases)))
    if not nome:
        m = re.search(r'Base:\s*<?\s*([^\s>|]+)', bruto[:3000], re.I)
        citada = (m.group(1) if m else '').lower()
        nome = next((b for b in bases if b.lower() in citada), None) or next(iter(bases), 'padrão')
    pedidas = [esquema] if esquema else bases.get(nome, [])
    return nome, [p for p in map(achar_pasta, pedidas) if p], pedidas


def verificar(caminho, base_forcada=None, esquema=None):
    with open(caminho, encoding='utf-8-sig', errors='replace') as f:
        bruto = f.read()
    sql = limpar(bruto)
    achados = []

    cabecalho = bruto[:3000].upper()
    rotulo = re.search(r'\b(LEITURA|EXTRA[CÇ][AÃ]O)\b', cabecalho)
    tipo = 'EXECUCAO' if re.search(r'EXECU[CÇ][AÃ]O', cabecalho) and 'ALTERA DADOS' in cabecalho else \
        None if not rotulo else 'LEITURA' if rotulo.group(1) == 'LEITURA' else 'EXTRACAO'
    if tipo is None:
        if '_correcao_' in caminho.lower() or '_reversao_' in caminho.lower():
            tipo = 'EXECUCAO'
        else:
            achados.append(('ERRO', 1, 'Cabeçalho sem rótulo LEITURA / EXECUÇÃO (altera dados) / EXTRAÇÃO.'))
            tipo = 'LEITURA'

    for m in re.finditer(r'^\s*GO\s*;?\s*$', sql, re.M | re.I):
        achados.append(('ERRO', linha_de(sql, m.start()), 'GO quebra o lote na ferramenta do DBA.'))
    for padrao, nome in [(r'\bLIMIT\s+\d', 'LIMIT'), (r'\bNVL\s*\(', 'NVL'), (r'\bROWNUM\b', 'ROWNUM'),
                         (r'::', "'::'"), (r'\bILIKE\b', 'ILIKE'), (r'\bDATE_TRUNC\b', 'DATE_TRUNC')]:
        for m in re.finditer(padrao, sql, re.I):
            achados.append(('ERRO', linha_de(sql, m.start()), '%s não é T-SQL.' % nome))

    for m in AGREG.finditer(sql):
        dentro = conteudo_parenteses(sql, m.end() - 1)
        if re.search(r'\bSELECT\b|\bEXISTS\b', dentro, re.I) or AGREG.search(dentro):
            achados.append(('ERRO', linha_de(sql, m.start()),
                            '%s(...) com subconsulta/EXISTS/agregação dentro: "Cannot perform an aggregate function...". '
                            'Use LEFT JOIN em derivada/CTE.' % m.group(1).upper()))

    vistos = {}
    for m in re.finditer(r'\bDECLARE\s+(@\w+)', sql, re.I):
        v = m.group(1).upper()
        if v in vistos:
            achados.append(('ERRO', linha_de(sql, m.start()), 'Variável %s declarada de novo (1ª na linha %d).' % (v, vistos[v])))
        else:
            vistos[v] = linha_de(sql, m.start())
    for m in re.finditer(r',\s*(@\w+)\s+(?:AS\s+)?(?:VARCHAR|NVARCHAR|INT|BIGINT|DATE|DATETIME|UNIQUEIDENTIFIER|DECIMAL|BIT|TABLE)', sql, re.I):
        v = m.group(1).upper()
        if v in vistos and vistos[v] != linha_de(sql, m.start()):
            achados.append(('ERRO', linha_de(sql, m.start()), 'Variável %s declarada de novo.' % v))
        vistos.setdefault(v, linha_de(sql, m.start()))

    if tipo in ('LEITURA', 'EXTRACAO'):
        for m in re.finditer(r'\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|DROP|ALTER|CREATE)\b', sql, re.I):
            achados.append(('ERRO', linha_de(sql, m.start()), '%s em script de LEITURA (o DBA rejeita).' % m.group(1).upper()))
        for m in re.finditer(r'\b(EXEC|EXECUTE)\b', sql, re.I):
            achados.append(('AVISO', linha_de(sql, m.start()), 'SQL dinâmico (EXEC) em LEITURA: confira que só gera SELECT.'))
        if re.search(r'\bSELECT\b[^;]*?\bINTO\s+#', sql, re.I | re.S) and tipo == 'LEITURA':
            m = re.search(r'\bINTO\s+#', sql, re.I)
            achados.append(('AVISO', linha_de(sql, m.start()), 'SELECT INTO #temp em LEITURA: confirme se o DBA aceita; prefira CTE/derivada.'))
    if tipo == 'EXECUCAO':
        exig = [(r'Cliente:', 'Cliente no cabeçalho'), (r'Ambiente:', 'Ambiente no cabeçalho'),
                (r'Justificativa:', 'Justificativa no cabeçalho'), (r'\bINTO\s+BKP_', 'backup SELECT ... INTO BKP_<n>_<TABELA>'),
                (r'\bBEGIN\s+TRAN', 'BEGIN TRAN'), (r'\bCOMMIT\b', 'COMMIT'), (r'\bROLLBACK\b', 'ROLLBACK'),
                (r'@@ROWCOUNT', 'conferência @@ROWCOUNT'), (r'\b(RAISERROR|THROW)\b', 'trava RAISERROR (ou THROW)')]
        for padrao, nome in exig:
            if not re.search(padrao, bruto, re.I):
                achados.append(('ERRO', 1, 'EXECUÇÃO sem %s.' % nome))
        if re.search(r'PREENCHER', bruto, re.I):
            achados.append(('ERRO', 1, 'Há "PREENCHER" no script: parâmetros precisam vir preenchidos.'))
        if re.search(r'@EFETIVAR|MODO\s+SIMULA', bruto, re.I):
            achados.append(('AVISO', 1, 'Modo simulação/@EFETIVAR: rodado como está, o script não grava. Confira se é isso mesmo.'))

    temps_vistas = set()
    for m in re.finditer(r'(#{1,2}[A-Za-z_]\w*)', sql):
        if TEMP_GENERICO.match(m.group(1)) and m.group(1).upper() not in temps_vistas:
            temps_vistas.add(m.group(1).upper())
            achados.append(('AVISO', linha_de(sql, m.start()),
                            '%s é nome genérico: pode colidir com #temp de script anterior na mesma sessão. Use prefixo exclusivo (#S1_...).' % m.group(1)))
    if CONFIG['colunas_texto']:
        nomes = '|'.join(map(re.escape, CONFIG['colunas_texto']))
        for m in re.finditer(r'\b(?:LEFT|RIGHT|SUBSTRING|UPPER|LOWER)\s*\(\s*(?:\w+\.)?(%s)\b' % nomes, sql, re.I):
            achados.append(('AVISO', linha_de(sql, m.start()), '%s (TEXT/NTEXT) sem CAST(... AS VARCHAR(MAX)).' % m.group(1)))

    # tabelas e colunas: cada nome tem de aparecer em algum script de banco da base (ou nas colunas confirmadas)
    base, pastas, pedidas = escolher_base(bruto, base_forcada, esquema)
    palavras = indice_palavras(pastas) if pastas else set()
    if len(palavras) > len(confirmadas()):
        achados += conferir_nomes(sql, palavras, base)
    else:
        motivo = 'não encontrados em %s' % ', '.join(pedidas) if pedidas else 'não cadastrados (config.json ou --esquema)'
        achados.append(('AVISO', 1, 'Scripts de banco %s: checagem de tabela e coluna não feita.' % motivo))
    return tipo, base, sorted(achados, key=lambda a: (a[0] != 'ERRO', a[1]))


def conferir_nomes(sql, palavras, base):
    achados, avisados, alias, tabelas = [], set(), {}, []
    locais = {w.upper() for w in re.findall(r'\bAS\s+\[?([A-Za-z_]\w*)', sql, re.I)}
    locais |= {w.upper() for w in re.findall(r'\b([A-Za-z_]\w*)\s*(?:\([^()]*\)\s*)?AS\s*\(', sql, re.I)}  # CTE
    locais |= {w.upper() for w in re.findall(r'(?<![.\w@])\[?([A-Za-z_]\w*)\]?\s*=\s*(?!=)', sql)}  # alias = expr
    # nome com até dois qualificadores (banco.esquema.tabela); as visões do SQL Server entram como SYS
    for m in re.finditer(r'\b(?:FROM|JOIN|INTO|UPDATE)\s+((?:\[?\w+\]?\.){0,2}\[?[A-Za-z_#]\w*\]?)(?!\w|\s*\()(?:\s+(?:AS\s+)?([A-Za-z_]\w*))?', sql, re.I):
        partes = re.sub(r'[\[\]]', '', m.group(1)).upper().split('.')
        t = 'SYS' if {'SYS', 'INFORMATION_SCHEMA'} & set(partes) else partes[-1]
        a = (m.group(2) or '').upper()
        if a and a not in PALAVRAS_SQL:
            alias[a] = t
        tabelas.append((t, m.start()))
    # UPDATE p ... FROM PEDIDO p: o "p" é apelido, não tabela
    apelidos = {a for a, t in alias.items() if a != t}
    for t, pos in tabelas:
        if t in apelidos or t.startswith(('BKP_', 'SYS', '#')) or t in locais or t in PALAVRAS_SQL or t in avisados:
            continue
        alias.setdefault(t, t)
        if CONFIG['prefixos'] and not t.startswith(tuple(CONFIG['prefixos'])):
            continue
        if t not in palavras:
            avisados.add(t)
            achados.append(('AVISO', linha_de(sql, pos), 'Tabela %s não aparece nos scripts de banco (base "%s").' % (t, base)))
    for m in re.finditer(r'\b([A-Za-z_]\w*)\]?\.\[?([A-Za-z_]\w{2,})\b(?!\]?\s*[.(])', sql):
        a, c = m.group(1).upper(), m.group(2).upper()
        if a in ('DBO', 'SYS', 'INFORMATION_SCHEMA') or c in locais or c in PALAVRAS_SQL or c in avisados or c.startswith(('BKP_', 'SYS')):
            continue
        tabela = alias.get(a)
        if tabela and (tabela.startswith(('#', 'BKP_', 'SYS')) or tabela in locais):
            continue  # temp, backup, visão do sistema ou CTE/derivada: colunas calculadas no próprio script
        if c not in palavras:
            avisados.add(c)
            achados.append(('AVISO', linha_de(sql, m.start()),
                            'Coluna %s%s não aparece em nenhum script de banco: risco de "Invalid column name" (base "%s"). Confira o CREATE/ALTER TABLE.'
                            % (c, ' (tabela %s)' % tabela if tabela else '', base)))
    return achados


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('arquivos', nargs='+')
    ap.add_argument('--base')
    ap.add_argument('--esquema', default=os.environ.get('VERIFICAR_SQL_ESQUEMA'))
    a = ap.parse_args()
    total_erros = 0
    for caminho in a.arquivos:
        tipo, b, achados = verificar(caminho, a.base, a.esquema)
        erros = sum(1 for x in achados if x[0] == 'ERRO')
        total_erros += erros
        print('== %s  [%s · base %s]  %d erro(s), %d aviso(s)' % (os.path.basename(caminho), tipo, b, erros, len(achados) - erros))
        for nivel, ln, msg in achados:
            print('  %-5s linha %-4s %s' % (nivel, ln, msg))
        if not achados:
            print('  OK: nenhuma regra violada.')
    sys.exit(1 if total_erros else 0)


if __name__ == '__main__':
    main()
