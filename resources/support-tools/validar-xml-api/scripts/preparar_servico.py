"""Gera o modelo de validacao (modelo.json) de um servico SOAP.

Fontes, por ordem de autoridade:
  1. WSDL/XSD do servico (estrutura, ORDEM dos elementos, tipos, namespaces) -> verdade tecnica
  2. Documentacao do servico (markdown) -> obrigatoriedade, enums, formatos, descricoes
Divergencias entre as duas sao gravadas no modelo e impressas.

Uso:
  python preparar_servico.py --servico pedidos-v1 --wsdl https://hml.exemplo.com/v1/ServicoDePedidos?wsdl --doc caminho\\doc.md
  python preparar_servico.py --servico pedidos-v1            (reprocessa com os arquivos ja salvos na pasta do servico)
  python preparar_servico.py --servico pedidos-v1 --atualizar-wsdl   (baixa de novo o WSDL da URL gravada)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import urllib.request
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from xmltree import parse  # noqa: E402

XS = "http://www.w3.org/2001/XMLSchema"
WSDL = "http://schemas.xmlsoap.org/wsdl/"
SOAP11 = "http://schemas.xmlsoap.org/wsdl/soap/"
SOAP12 = "http://schemas.xmlsoap.org/wsdl/soap12/"

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVICOS = os.path.join(BASE, "servicos")


def chave(ns, nome):
    return f"{ns}|{nome}"


# --------------------------------------------------------------------- WSDL
def ler_wsdl(texto: str):
    raiz = parse(texto)
    tipos: dict = {}
    globais: dict = {}

    def tipo_ref(no, attr="type"):
        v = no.attrs.get(attr)
        if not v:
            return None
        ns, nome = no.resolver_qname(v)
        return "xsd:" + nome if ns == XS else chave(ns, nome)

    def ler_complex(ct, tns, nome):
        t = {"nome": nome, "ns": tns, "base": None, "campos": []}
        alvo = ct
        cc = ct.filho("complexContent", XS)
        if cc is not None:
            ext = cc.filho("extension", XS)
            if ext is not None:
                t["base"] = tipo_ref(ext, "base")
                alvo = ext
        seq = alvo.filho("sequence", XS) or alvo.filho("all", XS)
        if seq is not None:
            for el in seq.elementos():
                if el.local != "element":
                    continue
                if "ref" in el.attrs:
                    rns, rnome = el.resolver_qname(el.attrs["ref"])
                    t["campos"].append({"nome": rnome, "ns": rns, "tipo": f"@ref:{chave(rns, rnome)}",
                                        "min": int(el.attrs.get("minOccurs", "1")),
                                        "max": -1 if el.attrs.get("maxOccurs") == "unbounded" else int(el.attrs.get("maxOccurs", "1")),
                                        "nillable": el.attrs.get("nillable") == "true"})
                    continue
                tp = tipo_ref(el)
                if tp is None:  # tipo anonimo
                    inner = el.filho("complexType", XS)
                    tp = chave(tns, f"{nome}.{el.attrs['name']}")
                    if inner is not None:
                        tipos[tp] = ler_complex(inner, tns, f"{nome}.{el.attrs['name']}")
                    else:
                        tp = "xsd:string"
                t["campos"].append({
                    "nome": el.attrs["name"], "ns": tns, "tipo": tp,
                    "min": int(el.attrs.get("minOccurs", "1")),
                    "max": -1 if el.attrs.get("maxOccurs") == "unbounded" else int(el.attrs.get("maxOccurs", "1")),
                    "nillable": el.attrs.get("nillable") == "true",
                })
        return t

    for schema in raiz.todos("schema", XS):
        tns = schema.attrs.get("targetNamespace", "")
        for f in schema.elementos():
            if f.local == "complexType":
                tipos[chave(tns, f.attrs["name"])] = ler_complex(f, tns, f.attrs["name"])
            elif f.local == "simpleType":
                r = f.filho("restriction", XS)
                enum = [e.attrs["value"] for e in (r.elementos() if r is not None else []) if e.local == "enumeration"]
                base = tipo_ref(r, "base") if r is not None else "xsd:string"
                tipos[chave(tns, f.attrs["name"])] = {"nome": f.attrs["name"], "ns": tns, "simples": True,
                                                       "base": base, "enum_xsd": enum}
            elif f.local == "element":
                tp = tipo_ref(f)
                if tp is None:
                    inner = f.filho("complexType", XS)
                    tp = chave(tns, f.attrs["name"] + "#elemento")
                    tipos[tp] = ler_complex(inner, tns, f.attrs["name"]) if inner is not None else {
                        "nome": f.attrs["name"], "ns": tns, "base": None, "campos": []}
                globais[chave(tns, f.attrs["name"])] = tp

    # ---- operacoes (mensagens -> portType -> binding)
    tns_wsdl = raiz.attrs.get("targetNamespace", "")
    mensagens = {}
    for m in raiz.elementos():
        if m.local == "message":
            partes = []
            for p in m.elementos():
                if p.local == "part" and "element" in p.attrs:
                    ns, nome = p.resolver_qname(p.attrs["element"])
                    partes.append({"parte": p.attrs["name"], "ns": ns, "nome": nome})
            mensagens[m.attrs["name"]] = partes

    operacoes = {}
    for binding in raiz.elementos():
        if binding.local != "binding":
            continue
        soap_ver = "1.2" if binding.filho("binding", SOAP12) is not None else "1.1"
        for op in binding.elementos():
            if op.local != "operation":
                continue
            soapop = op.filho("operation", SOAP11) or op.filho("operation", SOAP12)
            entrada = op.filho("input", WSDL)
            headers = []
            if entrada is not None:
                for h in entrada.elementos():
                    if h.local == "header":
                        _, msg = h.resolver_qname(h.attrs["message"])
                        for parte in mensagens.get(msg, []):
                            if parte["parte"] == h.attrs.get("part"):
                                headers.append({"ns": parte["ns"], "nome": parte["nome"],
                                                "tipo": globais.get(chave(parte["ns"], parte["nome"]))})
            operacoes[op.attrs["name"]] = {
                "soapAction": soapop.attrs.get("soapAction") if soapop is not None else None,
                "soap": soap_ver, "headers": headers,
            }
    for pt in raiz.elementos():
        if pt.local != "portType":
            continue
        for op in pt.elementos():
            if op.local != "operation" or op.attrs["name"] not in operacoes:
                continue
            entrada = op.filho("input", WSDL)
            _, msg = entrada.resolver_qname(entrada.attrs["message"])
            parte = mensagens.get(msg, [None])[0]
            if parte:
                operacoes[op.attrs["name"]]["elemento"] = {"ns": parte["ns"], "nome": parte["nome"]}
                operacoes[op.attrs["name"]]["tipo"] = globais.get(chave(parte["ns"], parte["nome"]))

    enderecos = [a.attrs.get("location") for a in raiz.todos("address") if a.attrs.get("location")]
    return {"tns": tns_wsdl, "tipos": tipos, "operacoes": operacoes, "enderecos": enderecos}


def achatar(tipos, chave_tipo, _vistos=None):
    """Campos do tipo incluindo os herdados (base primeiro, como o WCF serializa)."""
    t = tipos.get(chave_tipo)
    if not t or t.get("simples"):
        return []
    base = achatar(tipos, t["base"]) if t.get("base") and not t["base"].startswith("xsd:") else []
    return base + t["campos"]


# --------------------------------------------------------------------- DOC
def ler_doc(texto: str):
    """Extrai tabelas 'Propriedades | Tipo | Descricao' do markdown da documentacao."""
    linhas = texto.splitlines()
    tipos: dict = {}
    meta = {}
    m = re.search(r"WSDL PRD:\s*(\S+)", texto)
    if m:
        meta["wsdl_prd"] = m.group(1)
    m = re.search(r"WSDL HML:\s*(\S+)", texto)
    if m:
        meta["wsdl_hml"] = m.group(1)
    m = re.search(r"Permiss[aã]o Necess[aá]ria:\s*\n?\s*(\S.*)", texto)
    if m:
        meta["permissao"] = m.group(1).strip()

    i = 0
    while i < len(linhas):
        if linhas[i].startswith("| Propriedades"):
            # nome do tipo: linhas nao-tabela acima
            acima = []
            j = i - 1
            while j >= 0 and len(acima) < 4:
                s = linhas[j].strip()
                if s.startswith("|"):
                    break
                if s:
                    acima.append(s)
                j -= 1
            # acima[0] = linha imediatamente acima
            if acima and acima[0].startswith("Utilizado por") and len(acima) >= 3:
                nome = acima[2]
            elif len(acima) >= 2:
                nome = acima[1]
            else:
                nome = acima[0] if acima else "?"
            i += 2
            campos = {}
            while i < len(linhas) and linhas[i].startswith("|"):
                cel = [c.strip() for c in linhas[i].strip().strip("|").split("|")]
                if len(cel) >= 3:
                    prop = cel[0]
                    flags = [f.strip() for f in prop.split("<br>")[1:]]
                    nome_campo = prop.split("<br>")[0].strip()
                    desc = cel[2]
                    enum = re.search(r"Valores permitidos:\s*(\w+)", desc)
                    fmt = re.search(r"Formato:\s*\(([^)]*)\)", desc)
                    campos[nome_campo] = {
                        "tipo_doc": cel[1],
                        "obrigatorio": any("Obrigat" in f for f in flags),
                        "classificavel": any("Classific" in f for f in flags),
                        "enum": enum.group(1) if enum else None,
                        "formato": fmt.group(1) if fmt else None,
                        "descricao": re.sub(r"\s*<br>\s*", " ", desc).strip(),
                    }
                i += 1
            if not nome.startswith("Lista<"):
                tipos.setdefault(nome, {}).update(campos)
            continue
        i += 1
    return tipos, meta


# --------------------------------------------------------------------- MERGE
def montar_modelo(servico, wsdl_info, doc_tipos, doc_meta, wsdl_url):
    tipos = wsdl_info["tipos"]
    alcancaveis = set()

    def visitar(k):
        if not k or k.startswith("xsd:") or k in alcancaveis or k not in tipos:
            return
        alcancaveis.add(k)
        t = tipos[k]
        if t.get("simples"):
            return
        if t.get("base"):
            visitar(t["base"])
        for c in t["campos"]:
            visitar(c["tipo"])

    for op in wsdl_info["operacoes"].values():
        visitar(op.get("tipo"))
        for h in op["headers"]:
            visitar(h.get("tipo"))

    modelo_tipos = {}
    divergencias = []
    usados_doc = set()
    for k in sorted(alcancaveis):
        t = tipos[k]
        if t.get("simples"):
            modelo_tipos[k] = t
            continue
        campos = [dict(c) for c in achatar(tipos, k)]
        doc = doc_tipos.get(t["nome"])
        if doc is not None:
            usados_doc.add(t["nome"])
            nomes_wsdl = {c["nome"] for c in campos}
            for c in campos:
                d = doc.get(c["nome"])
                if d:
                    c.update({kk: d[kk] for kk in ("obrigatorio", "classificavel", "enum", "formato", "descricao")})
            for nome_doc in doc:
                if nome_doc not in nomes_wsdl:
                    divergencias.append(f"{t['nome']}.{nome_doc}: documentado mas NAO existe no WSDL")
            for c in campos:
                if c["nome"] not in doc and not c["nome"].startswith("ExtensionData"):
                    divergencias.append(f"{t['nome']}.{c['nome']}: existe no WSDL mas NAO esta documentado")
        modelo_tipos[k] = {"nome": t["nome"], "ns": t["ns"], "campos": campos,
                           "documentado": doc is not None}
    for nome in doc_tipos:
        if nome not in usados_doc and not any(t["nome"] == nome for t in tipos.values()):
            divergencias.append(f"Tipo '{nome}' documentado mas sem complexType de mesmo nome no WSDL")

    return {
        "servico": servico,
        "gerado_em": date.today().isoformat(),
        "wsdl_url": wsdl_url,
        "documentacao": doc_meta,
        "enderecos": wsdl_info["enderecos"],
        "operacoes": wsdl_info["operacoes"],
        "tipos": modelo_tipos,
        "divergencias_doc_wsdl": divergencias,
    }


def baixar(url):
    if not url.lower().endswith("wsdl") and "?" not in url:
        url += "?singleWsdl"
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read().decode("utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--servico", required=True, help="id da pasta, ex: pedidos-v1")
    ap.add_argument("--wsdl", help="URL ou arquivo do WSDL (de preferencia HML)")
    ap.add_argument("--doc", help="markdown da documentacao do servico")
    ap.add_argument("--atualizar-wsdl", action="store_true")
    a = ap.parse_args()

    pasta = os.path.join(SERVICOS, a.servico)
    os.makedirs(pasta, exist_ok=True)
    arq_wsdl = os.path.join(pasta, "servico.wsdl")
    arq_doc = os.path.join(pasta, "documentacao.md")
    arq_modelo = os.path.join(pasta, "modelo.json")
    anterior = json.load(open(arq_modelo, encoding="utf-8")) if os.path.exists(arq_modelo) else {}

    if a.doc:
        shutil.copyfile(a.doc, arq_doc)
    doc_tipos, doc_meta = ler_doc(open(arq_doc, encoding="utf-8").read()) if os.path.exists(arq_doc) else ({}, {})

    wsdl_url = a.wsdl or anterior.get("wsdl_url") or doc_meta.get("wsdl_hml")
    if a.wsdl and os.path.exists(a.wsdl):
        shutil.copyfile(a.wsdl, arq_wsdl)
        wsdl_url = anterior.get("wsdl_url") or doc_meta.get("wsdl_hml")
    elif a.wsdl or a.atualizar_wsdl or not os.path.exists(arq_wsdl):
        if not wsdl_url:
            sys.exit("Informe --wsdl (URL ou arquivo).")
        print(f"Baixando WSDL: {wsdl_url}")
        open(arq_wsdl, "w", encoding="utf-8").write(baixar(wsdl_url))

    info = ler_wsdl(open(arq_wsdl, encoding="utf-8").read())
    modelo = montar_modelo(a.servico, info, doc_tipos, doc_meta, wsdl_url)
    json.dump(modelo, open(arq_modelo, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    print(f"Modelo gravado: {arq_modelo}")
    print(f"Operacoes: {', '.join(modelo['operacoes'])}")
    print(f"Tipos alcancaveis: {len(modelo['tipos'])} | documentados: "
          f"{sum(1 for t in modelo['tipos'].values() if t.get('documentado'))}")
    if modelo["divergencias_doc_wsdl"]:
        print(f"\nDivergencias doc x WSDL ({len(modelo['divergencias_doc_wsdl'])}):")
        for d in modelo["divergencias_doc_wsdl"]:
            print("  -", d)


if __name__ == "__main__":
    main()
