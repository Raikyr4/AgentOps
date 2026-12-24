"""Valida um request SOAP (XML) contra o modelo de um servico.

Entradas aceitas:
  --arquivo request.xml                      XML solto (envelope SOAP completo ou so o corpo da operacao)
  --soapui projeto.xml --request "Nome"      request salvo num projeto SoapUI (con:call)
  --listar-soapui projeto.xml                lista os requests de um projeto SoapUI (sem conteudo)

Saidas:
  relatorio em texto (padrao) ou --json
  --reordenar saida.xml   grava copia com os elementos na ORDEM do XSD (unica correcao automatica segura)
  --esqueleto saida.xml   gera um request minimo com os campos obrigatorios da doc, na ordem correta

Valores do cabecalho SOAP (credenciais e contexto) NUNCA sao impressos.

Uso:
  python validar_xml.py --servico exemplo-pedidos --arquivo request.xml
  python validar_xml.py --servico exemplo-pedidos --soapui C:\\...\\Projeto-soapui-project.xml --request "Salvar Request 1"
"""
from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import sys
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from xmltree import Comentario, No, parse, serializar  # noqa: E402

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOAP_ENV = {"http://schemas.xmlsoap.org/soap/envelope/": "1.1",
            "http://www.w3.org/2003/05/soap-envelope": "1.2"}
PLACEHOLDERS = re.compile(r"^(\?|PREENCHER|TODO|XXX+|<.*>|\$\{.*\})$", re.I)
INT_LIMITES = {"int": (-2**31, 2**31 - 1), "long": (-2**63, 2**63 - 1), "short": (-2**15, 2**15 - 1),
               "byte": (-128, 127), "unsignedByte": (0, 255), "unsignedInt": (0, 2**32 - 1),
               "unsignedShort": (0, 65535), "unsignedLong": (0, 2**64 - 1)}
SEV_ORDEM = {"ERRO": 0, "AVISO": 1, "INFO": 2}


class Validador:
    def __init__(self, modelo, enums, regras):
        self.m = modelo
        self.tipos = modelo["tipos"]
        self.enums = enums
        self.regras = regras
        self.achados = []
        self.enums_lidos = []
        self.em_header = False

    # ------------------------------------------------------------ util
    def add(self, sev, no, msg, campo=None):
        linha = no.linha if isinstance(no, No) else None
        caminho = campo or (no.caminho() if isinstance(no, No) else "")
        caminho = re.sub(r"^Envelope/(Body|Header)/", "", caminho)
        self.achados.append({"sev": sev, "linha": linha, "caminho": caminho, "msg": msg})

    def valor(self, no, texto):
        return "***" if self.em_header else texto

    # ------------------------------------------------------------ entrada
    def validar_documento(self, raiz: No, operacao: str | None):
        ops = self.m["operacoes"]
        corpo = raiz
        if raiz.local == "Envelope":
            ver = SOAP_ENV.get(raiz.ns)
            if ver is None:
                self.add("ERRO", raiz, f"Namespace do Envelope desconhecido: '{raiz.ns}'")
            body = raiz.filho("Body", raiz.ns)
            header = raiz.filho("Header", raiz.ns)
            if body is None:
                self.add("ERRO", raiz, "Envelope sem <Body>")
                return
            els = body.elementos()
            if len(els) != 1:
                self.add("ERRO", body, f"<Body> deve conter exatamente 1 elemento de operacao (tem {len(els)})")
                if not els:
                    return
            corpo = els[0]
        else:
            header = None
            ver = None
            self.add("INFO", raiz, "XML sem Envelope SOAP: validando somente o corpo da operacao "
                                   "(cabecalho de autenticacao nao verificado)")

        # identifica operacao
        op_nome = operacao or corpo.local
        if op_nome not in ops:
            self.add("ERRO", corpo, f"Operacao '{corpo.local}' nao existe no servico "
                                    f"'{self.m['servico']}'. Operacoes: {', '.join(ops)}")
            return
        op = ops[op_nome]
        if ver and ver != op.get("soap", "1.1"):
            self.add("ERRO", raiz, f"Envelope SOAP {ver}, mas o binding do servico e SOAP {op['soap']}")
        esp = op["elemento"]
        if corpo.local != esp["nome"] or corpo.ns != esp["ns"]:
            dica = ""
            m = re.search(r"/v(\d+)$", corpo.ns or "")
            m2 = re.search(r"/v(\d+)$", esp["ns"])
            if m and m2 and m.group(1) != m2.group(1):
                dica = (f" -> request montado para a V{m.group(1)} e enviado a um servico V{m2.group(1)}: "
                        f"troque o namespace do prefixo da operacao para '{esp['ns']}' e a URL do endpoint")
            self.add("ERRO", corpo, f"Elemento da operacao e {{{corpo.ns}}}{corpo.local}; esperado "
                                    f"{{{esp['ns']}}}{esp['nome']}{dica}")
        if header is not None:
            self.validar_headers(header, op)
        elif raiz.local == "Envelope" and op.get("headers"):
            self.add("INFO", raiz, "Envelope sem <Header>: normal em XML extraido de chamado; para enviar, inclua "
                                   + " e ".join(h["nome"] for h in op["headers"]) + " (o SoapUI gera no template)",
                     campo="Header")
        self.validar_complexo(corpo, op["tipo"])
        self.aplicar_regras(corpo)

    def validar_headers(self, header, op):
        self.em_header = True
        try:
            for h in op.get("headers", []):
                no = header.filho(h["nome"], h["ns"]) if header is not None else None
                if no is None:
                    alt = header.filho(h["nome"]) if header is not None else None
                    if alt is not None:
                        self.add("ERRO", alt, f"Cabecalho {h['nome']} com namespace '{alt.ns}', esperado '{h['ns']}'")
                    else:
                        self.add("ERRO", header if header is not None else None,
                                 f"Cabecalho obrigatorio <{h['nome']}> ({h['ns']}) ausente - a chamada falha na autenticacao/contexto",
                                 campo="Header")
                    continue
                self.validar_complexo(no, h["tipo"])
        finally:
            self.em_header = False

    # ------------------------------------------------------------ estrutura
    def validar_complexo(self, no: No, chave_tipo: str):
        t = self.tipos.get(chave_tipo)
        if t is None:
            self.add("AVISO", no, f"Tipo {chave_tipo} fora do modelo - conteudo nao validado")
            return
        if no.is_nil():
            return
        if no.texto_limpo() and not no.elementos():
            self.add("ERRO", no, f"<{no.local}> e um objeto ({t['nome']}) mas recebeu texto "
                                 f"'{self.valor(no, no.texto_limpo())}' - informe os subcampos")
            return
        campos = t["campos"]
        idx = {(c["ns"], c["nome"]): i for i, c in enumerate(campos)}
        por_nome = {c["nome"]: c for c in campos}
        contagem = {}
        maior_idx, maior_nome = -1, None
        for f in no.elementos():
            k = (f.ns, f.local)
            if k not in idx:
                if f.local in por_nome:
                    self.add("ERRO", f, f"<{f.local}> no namespace '{f.ns}', esperado '{por_nome[f.local]['ns']}' "
                                        f"- o WCF IGNORA o campo silenciosamente")
                    contagem[(por_nome[f.local]["ns"], f.local)] = 1
                    self.validar_campo(f, por_nome[f.local])  # segue validando o conteudo
                    continue
                sug = difflib.get_close_matches(f.local, list(por_nome), n=1, cutoff=0.75)
                dica = f" Voce quis dizer <{sug[0]}>?" if sug else ""
                lista = self._item_de_lista(campos)
                if lista and f.local in {c["nome"] for c in self._campos(lista[1])}:
                    dica = f" Parece campo de item de lista: envolva cada item em <{lista[0]}>."
                self.add("ERRO", f, f"<{f.local}> nao existe em {t['nome']} - o WCF IGNORA o campo silenciosamente.{dica}")
                continue
            i = idx[k]
            c = campos[i]
            contagem[k] = contagem.get(k, 0) + 1
            if c["max"] == 1 and contagem[k] == 2:
                self.add("ERRO", f, f"<{f.local}> repetido em {t['nome']} (aceita 1 ocorrencia)")
            if i < maior_idx:
                self.add("ERRO", f, f"<{f.local}> fora de ordem: no XSD ele vem ANTES de <{maior_nome}>. "
                                    f"O DataContractSerializer descarta elementos fora de ordem SEM erro "
                                    f"(o valor chega nulo). Use --reordenar.")
            else:
                maior_idx, maior_nome = i, f.local
            self.validar_campo(f, c)
        # obrigatorios
        for c in campos:
            if (c["ns"], c["nome"]) in contagem:
                continue
            if c["min"] >= 1 and not c.get("nillable"):
                self.add("ERRO", no, f"Campo <{c['nome']}> obrigatorio pelo XSD (minOccurs={c['min']}) ausente",
                         campo=f"{self._cam(no)}/{c['nome']}")
            elif c["min"] >= 1:
                self.add("AVISO", no, f"Campo <{c['nome']}> tem minOccurs={c['min']} no XSD e esta ausente",
                         campo=f"{self._cam(no)}/{c['nome']}")
            elif c.get("obrigatorio"):
                so_cadastro = "apenas para cadastro" in (c.get("descricao") or "")
                sev = "AVISO" if so_cadastro else "ERRO"
                extra = " (doc: obrigatorio apenas para cadastro)" if so_cadastro else ""
                self.add(sev, no, f"Campo obrigatorio pela documentacao ausente: <{c['nome']}>{extra}",
                         campo=f"{self._cam(no)}/{c['nome']}")

    def _cam(self, no):
        return re.sub(r"^Envelope/(Body|Header)/", "", no.caminho())

    def _campos(self, chave_tipo):
        t = self.tipos.get(chave_tipo)
        return t.get("campos", []) if t else []

    def _item_de_lista(self, campos):
        if len(campos) == 1 and campos[0]["max"] == -1:
            return campos[0]["nome"], campos[0]["tipo"]
        return None

    # ------------------------------------------------------------ valores
    def validar_campo(self, no: No, c):
        tipo = c["tipo"]
        if no.is_nil():
            if not c.get("nillable"):
                self.add("ERRO", no, f"xsi:nil em <{no.local}>, que nao e nillable")
            elif c.get("obrigatorio"):
                self.add("ERRO", no, f"<{no.local}> e obrigatorio pela documentacao mas foi enviado nulo (xsi:nil)")
            return
        if not tipo.startswith("xsd:"):
            if tipo in self.tipos and self.tipos[tipo].get("simples"):
                return self.validar_simples(no, c, self.tipos[tipo].get("base", "xsd:string"),
                                            self.tipos[tipo].get("enum_xsd"))
            return self.validar_complexo(no, tipo)
        self.validar_simples(no, c, tipo, None)

    def validar_simples(self, no, c, tipo, enum_xsd):
        if no.elementos():
            self.add("ERRO", no, f"<{no.local}> e um valor simples ({tipo}) mas contem elementos filhos")
            return
        v = no.texto_limpo()
        bruto = no.texto
        xt = tipo[4:]
        nome = no.local
        mostra = self.valor(no, v)
        if v == "":
            if xt == "string":
                self.add("AVISO", no, f"<{nome}> vazio: envia string vazia (pode sobrescrever o valor existente). "
                                      f"Omita a tag se nao quiser informar")
            else:
                self.add("ERRO", no, f"<{nome}> vazio em campo {xt}: falha de desserializacao no WCF. "
                                     f"Omita a tag ou use xsi:nil=\"true\"")
            return
        if PLACEHOLDERS.match(v):
            self.add("ERRO", no, f"<{nome}> com valor de preenchimento pendente '{mostra}'"
                                 + (" (padrao do template do SoapUI)" if v == "?" else ""))
            return
        if xt in INT_LIMITES:
            if not re.fullmatch(r"[+-]?\d+", v):
                self.add("ERRO", no, f"<{nome}>='{mostra}' nao e inteiro ({xt})")
                return
            lo, hi = INT_LIMITES[xt]
            if not lo <= int(v) <= hi:
                self.add("ERRO", no, f"<{nome}>='{mostra}' fora do intervalo de {xt}")
                return
            self.validar_enum(no, c, int(v))
        elif xt == "boolean":
            if v not in ("true", "false", "1", "0"):
                self.add("ERRO", no, f"<{nome}>='{mostra}' invalido para boolean: use 1/0 ou true/false (minusculo)")
        elif xt in ("decimal", "double", "float"):
            if "," in v:
                self.add("ERRO", no, f"<{nome}>='{mostra}': separador decimal deve ser ponto, sem separador de milhar")
            elif not re.fullmatch(r"[+-]?(\d+(\.\d*)?|\.\d+)" + (r"([eE][+-]?\d+)?" if xt != "decimal" else ""), v):
                self.add("ERRO", no, f"<{nome}>='{mostra}' nao e numero ({xt})")
        elif xt == "dateTime":
            self.validar_data(no, v)
        elif xt == "base64Binary":
            if not re.fullmatch(r"[A-Za-z0-9+/\s]*={0,2}", v) or len(re.sub(r"\s", "", v)) % 4:
                self.add("ERRO", no, f"<{nome}> nao e base64 valido")
        elif xt == "guid" or (tipo.endswith("|guid")):
            if not re.fullmatch(r"[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}", v):
                self.add("ERRO", no, f"<{nome}>='{mostra}' nao e GUID")
        elif xt == "string":
            if bruto != bruto.strip() and not self.em_header:
                self.add("AVISO", no, f"<{nome}> tem espacos/quebras de linha antes ou depois do valor (sao enviados)")
            self.validar_por_nome(no, c, v)
        if enum_xsd and v not in enum_xsd:
            self.add("ERRO", no, f"<{nome}>='{mostra}' fora da enumeracao do XSD: {', '.join(enum_xsd)}")

    def validar_data(self, no, v):
        m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?", v)
        if not m:
            dica = " (formato brasileiro? use yyyy-MM-dd)" if re.fullmatch(r"\d{2}/\d{2}/\d{4}", v) else ""
            self.add("ERRO", no, f"<{no.local}>='{self.valor(no, v)}' nao e data valida; formato yyyy-MM-dd{dica}")
            return
        try:
            d = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            self.add("ERRO", no, f"<{no.local}>='{self.valor(no, v)}' e uma data inexistente")
            return
        if d.year < 1900:
            self.add("AVISO", no, f"<{no.local}>='{self.valor(no, v)}' com ano < 1900 (valor default/minimo?)")
        if "Nascimento" in no.local and d > date.today():
            self.add("ERRO", no, f"<{no.local}>='{self.valor(no, v)}' no futuro")

    def validar_enum(self, no, c, valor):
        nome_enum = c.get("enum")
        if not nome_enum or self.em_header:
            return
        e = self.enums.get(nome_enum)
        if not e:
            self.enums_lidos.append((self._cam(no), valor, nome_enum, None))
            return
        inv = {v: k for k, v in e["valores"].items()}
        if valor not in inv:
            ordenados = sorted(e["valores"].items(), key=lambda kv: kv[1])
            amostra = ", ".join(f"{v}={k[:30]}" for k, v in ordenados[:8])
            fonte = os.path.basename(e.get("fonte", "")) or "?"
            self.add("AVISO", no, f"<{no.local}>={valor} nao existe em {nome_enum} ({len(ordenados)} valores; "
                                  f"fonte local: {fonte}). Ex.: {amostra}{' ...' if len(ordenados) > 8 else ''}")
        self.enums_lidos.append((self._cam(no), valor, nome_enum, inv.get(valor)))

    def validar_por_nome(self, no, c, v):
        if self.em_header:
            return
        nome = no.local
        pai = no.pai.local if no.pai is not None else ""
        if nome in ("Cpf", "CpfCnpj"):
            dig = re.sub(r"\D", "", v)
            if dig != v:
                self.add("AVISO", no, f"<{nome}>='{v}' com pontuacao - envie apenas digitos")
            if len(dig) == 11:
                if not cpf_valido(dig):
                    self.add("ERRO", no, f"<{nome}>='{v}': CPF com digito verificador invalido")
            elif len(dig) == 14:
                if not cnpj_valido(dig):
                    self.add("ERRO", no, f"<{nome}>='{v}': CNPJ com digito verificador invalido")
            else:
                self.add("ERRO", no, f"<{nome}>='{v}': deve ter 11 (CPF) ou 14 (CNPJ) digitos"
                                     + (" - zero a esquerda perdido?" if len(dig) in (10, 13) else ""))
        elif nome in ("Cep", "CepCaixaPostal"):
            if not re.fullmatch(r"\d{8}", v):
                self.add("ERRO" if re.sub(r"\D", "", v) != v or len(v) != 8 else "AVISO", no,
                         f"<{nome}>='{v}': CEP deve ter 8 digitos, sem hifen")
        elif nome == "Numero" and pai == "PisPasep":
            dig = re.sub(r"\D", "", v)
            if len(dig) != 11 or not pis_valido(dig):
                self.add("ERRO", no, f"PIS/PASEP '{v}' invalido (11 digitos com DV)")
        elif nome.startswith("Email"):
            if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v):
                self.add("ERRO", no, f"<{nome}>='{v}' nao parece e-mail valido")

    # ------------------------------------------------------------ regras do servico
    def aplicar_regras(self, op_no: No):
        param = op_no.elementos()[0].local if op_no.elementos() else None
        for r in self.regras:
            # regra so vale para operacoes cujo parametro tem o nome indicado (ex.: 'pedido')
            if r.get("parametro") and r["parametro"] != param:
                continue
            contexto = r.get("contexto", "")
            alvos = list(achar_contexto(op_no, contexto))
            for ctx in alvos:
                if not all(condicao(ctx, cond) for cond in r.get("se", [])):
                    continue
                sev = r.get("severidade", "AVISO")
                tipo = r["tipo"]
                if tipo == "exige":
                    faltam = [p for p in r["campos"] if achar(ctx, p) is None]
                    if faltam:
                        self.add(sev, ctx, f"[{r['id']}] {r['mensagem']} Ausente(s): {', '.join(faltam)}")
                elif tipo == "proibe":
                    presentes = [p for p in r["campos"] if achar(ctx, p) is not None]
                    if presentes:
                        self.add(sev, ctx, f"[{r['id']}] {r['mensagem']} Presente(s): {', '.join(presentes)}")
                elif tipo == "regex":
                    n = achar(ctx, r["campo"])
                    if n is not None and not re.fullmatch(r["padrao"], n.texto_limpo()):
                        self.add(sev, n, f"[{r['id']}] {r['mensagem']} (valor '{n.texto_limpo()}')")
                elif tipo == "iguais":
                    ns = [achar(ctx, p) for p in r["campos"]]
                    vals = {n.texto_limpo()[:10] for n in ns if n is not None}
                    if len(vals) > 1:
                        self.add(sev, ctx, f"[{r['id']}] {r['mensagem']} Valores: " +
                                 ", ".join(f"{p}={n.texto_limpo() if n is not None else '-'}" for p, n in zip(r["campos"], ns)))
                elif tipo == "data_ordem":  # campos[0] <= campos[1]
                    a, b = (achar(ctx, p) for p in r["campos"])
                    iso = re.compile(r"\d{4}-\d{2}-\d{2}")
                    if (a is not None and b is not None and iso.match(a.texto_limpo()) and iso.match(b.texto_limpo())
                            and a.texto_limpo()[:10] > b.texto_limpo()[:10]):
                        self.add(sev, b, f"[{r['id']}] {r['mensagem']} ({r['campos'][0]}={a.texto_limpo()} > "
                                         f"{r['campos'][1]}={b.texto_limpo()})")
                elif tipo == "nota":
                    self.add(sev, ctx, f"[{r['id']}] {r['mensagem']}")


# ---------------------------------------------------------------- caminhos
def achar(no: No, caminho: str):
    atual = no
    for parte in [p for p in caminho.split("/") if p]:
        if parte == "..":
            atual = atual.pai
            continue
        atual = atual.filho(parte)
        if atual is None:
            return None
    return atual


def achar_contexto(op_no: No, contexto: str):
    """'' = elemento-parametro da operacao (ex: <pedido>); '**/X' = todo descendente X."""
    param = op_no.elementos()[0] if op_no.elementos() else op_no
    if not contexto:
        yield param
    elif contexto.startswith("**/"):
        partes = contexto[3:].split("/")
        for n in param.todos(partes[-1]):
            ok, p = True, n.pai
            for anc in reversed(partes[:-1]):
                if p is None or p.local != anc:
                    ok = False
                    break
                p = p.pai
            if ok:
                yield n
    else:
        n = achar(param, contexto)
        if n is not None:
            yield n


def condicao(ctx: No, cond: dict) -> bool:
    n = achar(ctx, cond["campo"])
    if "presente" in cond:
        return (n is not None) == cond["presente"]
    if n is None:
        return False
    v = n.texto_limpo()
    if "igual" in cond:
        return v in [str(x) for x in cond["igual"]]
    if "diferente" in cond:
        return v not in [str(x) for x in cond["diferente"]]
    if "igual_campo" in cond:
        o = achar(ctx, cond["igual_campo"])
        return o is not None and o.texto_limpo() == v
    return True


# ---------------------------------------------------------------- documentos
def cpf_valido(d):
    if len(set(d)) == 1:
        return False
    for n in (9, 10):
        s = sum(int(d[i]) * (n + 1 - i) for i in range(n))
        if (s * 10 % 11) % 10 != int(d[n]):
            return False
    return True


def cnpj_valido(d):
    if len(set(d)) == 1:
        return False
    for n in (12, 13):
        pesos = list(range(n - 7, 1, -1)) + list(range(9, 1, -1))
        s = sum(int(d[i]) * pesos[i] for i in range(n))
        dv = 0 if s % 11 < 2 else 11 - s % 11
        if dv != int(d[n]):
            return False
    return True


def pis_valido(d):
    pesos = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    s = sum(int(d[i]) * pesos[i] for i in range(10))
    dv = 11 - s % 11
    dv = 0 if dv >= 10 else dv
    return dv == int(d[10])


# ---------------------------------------------------------------- reordenar / esqueleto
def reordenar(no: No, chave_tipo: str, tipos: dict):
    t = tipos.get(chave_tipo)
    if not t or t.get("simples"):
        return
    campos = t["campos"]
    idx = {(c["ns"], c["nome"]): i for i, c in enumerate(campos)}
    grupos, pend = [], []
    for f in no.filhos:
        if isinstance(f, Comentario):
            pend.append(f)
            continue
        grupos.append((idx.get((f.ns, f.local), len(campos)), len(grupos), pend + [f]))
        pend = []
        if (f.ns, f.local) in idx:
            c = campos[idx[(f.ns, f.local)]]
            if not c["tipo"].startswith("xsd:"):
                reordenar(f, c["tipo"], tipos)
    grupos.sort(key=lambda g: (g[0], g[1]))
    no.filhos = [x for g in grupos for x in g[2]] + pend


def reordenar_documento(raiz: No, modelo):
    corpo = raiz
    if raiz.local == "Envelope":
        body = raiz.filho("Body", raiz.ns)
        corpo = body.elementos()[0]
        header = raiz.filho("Header", raiz.ns)
        op = modelo["operacoes"].get(corpo.local, {})
        for h in op.get("headers", []):
            hn = header.filho(h["nome"], h["ns"]) if header is not None else None
            if hn is not None:
                reordenar(hn, h["tipo"], modelo["tipos"])
    op = modelo["operacoes"].get(corpo.local)
    if op:
        reordenar(corpo, op["tipo"], modelo["tipos"])


def esqueleto(modelo, operacao, enums):
    op = modelo["operacoes"][operacao]
    tipos = modelo["tipos"]
    prefixos = {}

    def pfx(ns):
        if ns not in prefixos:
            base = re.sub(r"[^a-z0-9]", "", ns.rstrip("/").split("/")[-1].lower()) or "ns"
            p, i = base, 1
            while p in prefixos.values() or p == "soapenv":
                i += 1
                p = f"{base}{i}"
            prefixos[ns] = p
        return prefixos[ns]

    def gerar(chave_tipo, nivel):
        out = []
        for c in tipos.get(chave_tipo, {}).get("campos", []):
            if not (c.get("obrigatorio") or c["min"] >= 1):
                continue
            pad = "  " * nivel
            tag = f"{pfx(c['ns'])}:{c['nome']}"
            if c["tipo"].startswith("xsd:"):
                dica = c["tipo"][4:]
                if c.get("enum"):
                    e = enums.get(c["enum"])
                    dica = f"{c['enum']}: " + (", ".join(f"{v}={k}" for k, v in list(e['valores'].items())[:8]) if e else "valores nao disponiveis localmente")
                elif c.get("formato"):
                    dica += f" {c['formato']}"
                out.append(f"{pad}<!-- {dica} -->")
                out.append(f"{pad}<{tag}>PREENCHER</{tag}>")
            else:
                filhos = gerar(c["tipo"], nivel + 1)
                if filhos:
                    out.append(f"{pad}<{tag}>")
                    out.extend(filhos)
                    out.append(f"{pad}</{tag}>")
                else:
                    out.append(f"{pad}<{tag}/>")
        return out

    corpo_param = tipos[op["tipo"]]["campos"][0]
    linhas_param = gerar(corpo_param["tipo"], 4)
    el = op["elemento"]
    header = []
    for h in op.get("headers", []):
        header.append(f"    <{pfx(h['ns'])}:{h['nome']}><!-- preencher no SoapUI (credenciais/contexto) --></{pfx(h['ns'])}:{h['nome']}>")
    op_tag = f"{pfx(el['ns'])}:{el['nome']}"
    par_tag = f"{pfx(corpo_param['ns'])}:{corpo_param['nome']}"
    xmlns = " ".join(f'xmlns:{p}="{ns}"' for ns, p in prefixos.items())
    return "\n".join([
        f'<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" {xmlns}>',
        "  <soapenv:Header>", *header, "  </soapenv:Header>",
        "  <soapenv:Body>", f"    <{op_tag}>", f"      <{par_tag}>",
        *linhas_param,
        f"      </{par_tag}>", f"    </{op_tag}>", "  </soapenv:Body>", "</soapenv:Envelope>", ""])


# ---------------------------------------------------------------- SoapUI
def soapui_requests(caminho):
    raiz = parse(open(caminho, "rb").read())
    for iface in raiz.todos("interface"):
        for op in iface.elementos():
            if op.local != "operation":
                continue
            for call in op.elementos():
                if call.local != "call":
                    continue
                req = call.filho("request")
                ep = call.filho("endpoint")
                yield {"interface": iface.attrs.get("name"), "operacao": op.attrs.get("name"),
                       "request": call.attrs.get("name"), "endpoint": ep.texto_limpo() if ep is not None else "",
                       "xml": req.texto if req is not None else ""}


# ---------------------------------------------------------------- main
def carregar_enums():
    enums = {}
    for nome in ("enums.json", "enums_manual.json"):  # manual sobrescreve
        p = os.path.join(BASE, "dados", nome)
        if os.path.exists(p):
            enums.update(json.load(open(p, encoding="utf-8")))
    return enums


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--servico")
    ap.add_argument("--arquivo")
    ap.add_argument("--soapui")
    ap.add_argument("--request")
    ap.add_argument("--listar-soapui")
    ap.add_argument("--operacao")
    ap.add_argument("--reordenar")
    ap.add_argument("--esqueleto")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    if a.listar_soapui:
        for r in soapui_requests(a.listar_soapui):
            print(f"{r['interface']} | {r['operacao']} | {r['request']} | {r['endpoint']}")
        return
    if not a.servico:
        disponiveis = sorted(d for d in os.listdir(os.path.join(BASE, "servicos"))
                             if os.path.isdir(os.path.join(BASE, "servicos", d)))
        sys.exit(f"Informe --servico. Disponiveis: {', '.join(disponiveis)}")

    pasta = os.path.join(BASE, "servicos", a.servico)
    modelo = json.load(open(os.path.join(pasta, "modelo.json"), encoding="utf-8"))
    regras_p = os.path.join(pasta, "regras.json")
    regras = []
    if os.path.exists(regras_p):
        arq_regras = json.load(open(regras_p, encoding="utf-8"))
        # 'parametro' no topo do arquivo vale para todas as regras que nao definem o seu
        regras = [{"parametro": arq_regras.get("parametro"), **r} for r in arq_regras["regras"]]
    enums = carregar_enums()

    if a.esqueleto:
        op = a.operacao or next(iter(modelo["operacoes"]))
        open(a.esqueleto, "w", encoding="utf-8").write(esqueleto(modelo, op, enums))
        print(f"Esqueleto de {op} gravado em {a.esqueleto}")
        return

    origem = a.arquivo
    endpoint = None
    if a.soapui:
        reqs = [r for r in soapui_requests(a.soapui) if r["request"] == a.request
                and (not a.operacao or r["operacao"] == a.operacao)]
        if not reqs:
            sys.exit(f"Request '{a.request}' nao encontrado. Use --listar-soapui.")
        if len(reqs) > 1:
            sys.exit(f"'{a.request}' existe em {len(reqs)} operacoes ({', '.join(r['operacao'] for r in reqs)}): "
                     f"informe --operacao.")
        texto = reqs[0]["xml"]
        endpoint = reqs[0]["endpoint"]
        origem = f"{a.soapui} :: {a.request}"
    else:
        texto = open(a.arquivo, "rb").read()

    v = Validador(modelo, enums, regras)
    try:
        raiz = parse(texto)
    except Exception as e:  # expat.ExpatError
        v.achados.append({"sev": "ERRO", "linha": getattr(e, "lineno", None), "caminho": "",
                          "msg": f"XML mal formado: {e}"})
        raiz = None
    if raiz is not None:
        v.validar_documento(raiz, a.operacao)
        if endpoint:
            esperado = [e.lower() for e in modelo.get("enderecos", [])]
            ver_ep = re.search(r"/v(\d+)/", endpoint.lower() + "/")
            ver_m = re.search(r"/v(\d+)/", (esperado[0] if esperado else "") + "/")
            if ver_ep and ver_m and ver_ep.group(1) != ver_m.group(1):
                v.add("ERRO", None, f"Endpoint do request SoapUI e V{ver_ep.group(1)} ({endpoint}); "
                                    f"o modelo e V{ver_m.group(1)}", campo="endpoint")

    if a.reordenar and raiz is not None:
        reordenar_documento(raiz, modelo)
        open(a.reordenar, "w", encoding="utf-8").write('<?xml version="1.0" encoding="UTF-8"?>\n' + serializar(raiz) + "\n")

    achados = sorted(v.achados, key=lambda x: (SEV_ORDEM[x["sev"]], x["linha"] or 0))
    n = {s: sum(1 for x in achados if x["sev"] == s) for s in SEV_ORDEM}
    if a.json:
        print(json.dumps({"origem": origem, "servico": a.servico, "totais": n, "achados": achados,
                          "enums": [{"caminho": c, "valor": val, "enum": e, "nome": nm} for c, val, e, nm in v.enums_lidos]},
                         ensure_ascii=False, indent=1))
        return

    print(f"Validacao: {origem}")
    print(f"Servico: {a.servico} (modelo de {modelo['gerado_em']}, WSDL {modelo.get('wsdl_url')})")
    print(f"Resultado: {n['ERRO']} erro(s), {n['AVISO']} aviso(s), {n['INFO']} info\n")
    for x in achados:
        lin = f"L{x['linha']}" if x["linha"] else "-"
        print(f"[{x['sev']}] {lin:>5}  {x['caminho']}\n         {x['msg']}")
    if v.enums_lidos:
        print("\nEnums informados:")
        for c, val, e, nm in v.enums_lidos:
            if e not in enums:
                desc = f"{e}: sem tabela local (nao verificado)"
            else:
                desc = f"{e}.{nm}" if nm else f"{e}: VALOR INEXISTENTE"
            print(f"  {re.sub(r'^[^/]+/[^/]+/', '', c)} = {val} -> {desc}")
    if a.reordenar and raiz is not None:
        print(f"\nCopia reordenada gravada em: {a.reordenar}")
    print("\nVEREDITO:", "NAO ENVIAR - corrigir os erros" if n["ERRO"] else
          ("PODE ENVIAR - revisar avisos" if n["AVISO"] else "OK para envio"))


if __name__ == "__main__":
    main()
