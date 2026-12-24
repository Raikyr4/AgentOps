"""Extrai valores de enums C# do codigo-fonte local para dados/enums.json.

Servicos WCF costumam expor enums como xsd:int no WSDL: os valores validos so existem no codigo
ou nos proxies gerados (Connected Services/*/Reference.cs).
Por padrao grava somente os enums citados nos modelos dos servicos (servicos/*/modelo.json).

Uso:
  python extrair_enums.py <pasta do codigo da API> [<outra pasta>...]
  python extrair_enums.py --todos <dirs...>      (grava todos os enums encontrados)
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAIDA = os.path.join(BASE, "dados", "enums.json")
IGNORAR = {"bin", "obj", "packages", "node_modules", ".git", ".svn", ".vs", "TestResults"}

RE_ENUM = re.compile(r"\benum\s+(\w+)\s*(?::\s*\w+)?\s*\{(.*?)\}", re.S)


def limpar(corpo: str) -> str:
    corpo = re.sub(r"/\*.*?\*/", "", corpo, flags=re.S)
    corpo = re.sub(r"//[^\n]*", "", corpo)
    corpo = re.sub(r"\[[^\]]*\]", "", corpo)  # atributos [EnumMember], [Description("...")]
    return corpo


def parse_membros(corpo: str):
    valores = {}
    atual = -1
    for item in limpar(corpo).split(","):
        item = item.strip()
        if not item:
            continue
        nome, _, expr = item.partition("=")
        nome, expr = nome.strip(), expr.strip()
        if not re.fullmatch(r"\w+", nome):
            continue
        if expr:
            try:
                atual = int(expr, 0)
            except ValueError:
                if expr in valores:
                    atual = valores[expr]
                else:
                    return None  # expressao que nao sabemos avaliar
        else:
            atual += 1
        valores[nome] = atual
    return valores


def referenciados():
    nomes = set()
    for arq in glob.glob(os.path.join(BASE, "servicos", "*", "modelo.json")):
        m = json.load(open(arq, encoding="utf-8"))
        for t in m["tipos"].values():
            for c in t.get("campos", []):
                if c.get("enum"):
                    nomes.add(c["enum"])
    return nomes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dirs", nargs="+")
    ap.add_argument("--todos", action="store_true")
    a = ap.parse_args()

    alvo = None if a.todos else referenciados()
    existente = json.load(open(SAIDA, encoding="utf-8")) if os.path.exists(SAIDA) else {}
    achados: dict = {}
    conflitos = []
    for d in a.dirs:
        for raiz, subdirs, arquivos in os.walk(d):
            subdirs[:] = [s for s in subdirs if s not in IGNORAR]
            for f in arquivos:
                if not f.endswith(".cs"):
                    continue
                caminho = os.path.join(raiz, f)
                try:
                    txt = open(caminho, encoding="utf-8-sig", errors="replace").read()
                except OSError:
                    continue
                if "enum " not in txt:
                    continue
                for m in RE_ENUM.finditer(txt):
                    nome = m.group(1)
                    if alvo is not None and nome not in alvo:
                        continue
                    vals = parse_membros(m.group(2))
                    if not vals:
                        continue
                    # a declaracao original tem prioridade sobre proxy gerado (Reference.cs)
                    fonte = os.path.basename(os.path.normpath(d)) + "/" + os.path.relpath(caminho, d).replace(os.sep, "/")
                    proxy = f.lower() == "reference.cs"
                    if nome in achados:
                        if achados[nome]["valores"] != vals:
                            conflitos.append(f"{nome}: {achados[nome]['fonte']} x {fonte}")
                        if achados[nome]["proxy"] and not proxy:
                            achados[nome] = {"valores": vals, "fonte": fonte, "proxy": proxy}
                        continue
                    achados[nome] = {"valores": vals, "fonte": fonte, "proxy": proxy}

    existente.update(achados)
    os.makedirs(os.path.dirname(SAIDA), exist_ok=True)
    json.dump(existente, open(SAIDA, "w", encoding="utf-8"), ensure_ascii=False, indent=1, sort_keys=True)
    print(f"Enums encontrados nesta execucao: {len(achados)} | total em {SAIDA}: {len(existente)}")
    if alvo is not None:
        faltam = sorted(alvo - set(existente))
        print(f"Referenciados pelos servicos e SEM valores conhecidos ({len(faltam)}): {', '.join(faltam)}")
    for c in conflitos[:20]:
        print("  conflito:", c)


if __name__ == "__main__":
    main()
