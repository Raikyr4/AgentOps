#!/usr/bin/env python3
"""Consulta os repositórios de requisitos da equipe (Git ou SVN).

Os repositórios ficam em repositorios.json, na pasta da skill (formato no SKILL.md).

Git: lido de um clone local. Índice montado com `git log --name-only` e texto lido com
`git cat-file --filters` (resolve LFS e caminhos longos). O clone é atualizado com
`git pull --ff-only` uma vez por dia.

SVN: sem checkout. Mantém um índice local dos caminhos (svn list -R --xml) e baixa sob
demanda só os documentos lidos (svn cat), com cache por revisão. Extrai texto de
.docx/.docm/.odt/.ods/.xlsx/.rtf/.txt/.htm/.eml usando apenas a biblioteca padrão;
.pdf usa pypdf se estiver instalado; .doc (binário) tem extração aproximada.

Uso (rodar com `python -I`):
  requisitos.py indexar   [--repo NOME|todos] [--forcar]
  requisitos.py arvore    [--repo R] [--pasta PREFIXO] [--profundidade N]
  requisitos.py buscar    TERMO... [--repo R] [--pasta PREFIXO] [--limite N] [--todos-tipos]
  requisitos.py ler       REPO:CAMINHO [--max N]
  requisitos.py conteudo  TERMO... --pasta PREFIXO [--repo R] [--max-docs N] [--contexto N]
  requisitos.py historico REPO:CAMINHO [--limite N]

CAMINHO é sempre relativo à raiz do repositório, como mostrado por `buscar`.
"""
import argparse
import concurrent.futures
import hashlib
import html
import io
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from urllib.parse import quote

CONFIG = os.environ.get("REQUISITOS_CONFIG") or os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "repositorios.json")
REPOS = {}  # nome -> endereço (SVN) ou pasta do clone (Git)
GIT = {}    # nome -> {"dir": pasta do clone, "web": endereço para links}


def carregar_config():
    try:
        with open(CONFIG, encoding="utf-8-sig") as f:
            lista = json.load(f).get("repositorios") or []
    except FileNotFoundError:
        lista = []
    except (ValueError, AttributeError) as e:
        raise SystemExit(f"{CONFIG} inválido: {e}")
    if not lista:
        raise SystemExit(f"Nenhum repositório de requisitos cadastrado. Preencha {CONFIG} (formato no SKILL.md desta skill).")
    for r in lista:
        nome, tipo = str(r.get("nome", "")), r.get("tipo")
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", nome) or nome == "todos" or nome in REPOS:
            raise SystemExit(f"repositorios.json: nome '{nome}' inválido ou repetido (use minúsculas, números, - e _).")
        if tipo == "git":
            var = "REQUISITOS_" + re.sub(r"\W", "_", nome).upper()
            pasta = os.environ.get(var) or r.get("pasta") or ""
            REPOS[nome] = os.path.expandvars(os.path.expanduser(pasta))
            GIT[nome] = {"dir": REPOS[nome], "web": (r.get("web") or "").rstrip("/"), "url": r.get("url") or "", "var": var}
        elif tipo == "svn" and r.get("url"):
            REPOS[nome] = r["url"].rstrip("/")
        else:
            raise SystemExit(f"repositorios.json: '{nome}' precisa de tipo git (com pasta) ou svn (com url).")


def exigir_clone(repo):
    g = GIT[repo]
    if not g["dir"] or not os.path.exists(os.path.join(g["dir"], ".git")):
        clonar = f"Clone {g['url']} e informe" if g["url"] else "Informe"
        raise SystemExit(f"Clone de '{repo}' não encontrado em '{g['dir']}'. {clonar} a pasta na variável {g['var']}.")


INDEX_TTL_DIAS = 7
GIT_PULL_TTL_HORAS = 24
DOC_EXTS = {".docx", ".docm", ".doc", ".odt", ".ods", ".rtf", ".pdf", ".xlsx",
            ".xls", ".txt", ".htm", ".html", ".eml", ".md"}
CACHE = os.environ.get("REQUISITOS_CACHE") or os.path.join(
    os.environ.get("LOCALAPPDATA") or os.path.expanduser("~/.cache"),
    "agentops", "requisitos")

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.stderr.reconfigure(encoding="utf-8", errors="replace")


# ---------------------------------------------------------------- utilidades

def norm(s):
    s = unicodedata.normalize("NFKD", s.lower())
    return "".join(c for c in s if not unicodedata.combining(c))


def svn(*args, binary=False):
    r = subprocess.run(["svn", "--non-interactive", *args], capture_output=True)
    if r.returncode != 0:
        raise SystemExit("svn falhou: " + r.stderr.decode("utf-8", "replace").strip())
    return r.stdout if binary else r.stdout.decode("utf-8", "replace")


def git(repo, *args, binary=False, checar=True):
    r = subprocess.run(["git", "-C", GIT[repo]["dir"], "-c", "core.quotepath=false",
                        "-c", "core.longpaths=true", *args], capture_output=True)
    if checar and r.returncode != 0:
        raise SystemExit("git falhou: " + r.stderr.decode("utf-8", "replace").strip())
    return r.stdout if binary else r.stdout.decode("utf-8", "replace")


def origem(repo):
    return f"git {GIT[repo]['dir']}" if repo in GIT else REPOS[repo]


def url_de(repo, caminho):
    if repo in GIT:
        web = GIT[repo]["web"]
        return web + "/" + quote(caminho.strip("/"), safe="/") if web else "(sem endereço web cadastrado)"
    return REPOS[repo] + "/" + quote(caminho.strip("/"), safe="/")


def fmt_rev(item):
    return f"@{item['r']}" if isinstance(item["r"], str) else f"r{item['r']}"


def repos_sel(repo):
    return list(REPOS) if repo in (None, "todos") else [repo]


def parse_ref(ref):
    if ":" not in ref or ref.split(":", 1)[0] not in REPOS:
        raise SystemExit(f"Referência inválida '{ref}'. Use REPO:CAMINHO. Repositórios: {', '.join(REPOS)}.")
    repo, caminho = ref.split(":", 1)
    return repo, caminho.strip("/")


# ---------------------------------------------------------------- índice

def index_path(repo):
    # o endereço entra no nome: dois times com o mesmo apelido de repositório não dividem o índice
    return os.path.join(CACHE, f"index-{repo}-{hashlib.sha1(REPOS[repo].encode()).hexdigest()[:8]}.json")


def indexar_git(repo, forcar=False):
    exigir_clone(repo)
    os.makedirs(CACHE, exist_ok=True)
    marca = index_path(repo)[:-5] + ".pull"
    if forcar or not os.path.exists(marca) or time.time() - os.path.getmtime(marca) > GIT_PULL_TTL_HORAS * 3600:
        print(f"[atualizando {repo}: git pull em {GIT[repo]['dir']}]", file=sys.stderr)
        r = subprocess.run(["git", "-C", GIT[repo]["dir"], "-c", "core.longpaths=true", "pull", "--ff-only", "-q"],
                           capture_output=True)
        if r.returncode == 0:
            open(marca, "w").close()
        else:
            print("[aviso: git pull falhou, usando o clone como está: "
                  + r.stderr.decode("utf-8", "replace").strip()[:300] + "]", file=sys.stderr)
    head = git(repo, "rev-parse", "--short=8", "HEAD").strip()
    p = index_path(repo)
    if not forcar and os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            if json.load(f).get("head") == head:
                return
    print(f"[indexando {repo} @ {head}]", file=sys.stderr)
    tamanhos = {}
    for linha in git(repo, "ls-tree", "-r", "-l", "-z", "HEAD").split("\0"):
        if "\t" in linha:
            meta, caminho = linha.split("\t", 1)
            tamanhos[caminho] = int(meta.split()[3]) if meta.split()[3].isdigit() else 0
    ultimo = {}
    atual = None
    for linha in git(repo, "log", "--format=%x01%h%x09%an%x09%ad", "--date=short", "--name-only",
                     "--no-renames", "HEAD").splitlines():
        if linha.startswith("\x01"):
            atual = linha[1:].split("\t")
        elif linha and atual and linha in tamanhos and linha not in ultimo:
            ultimo[linha] = atual
        if len(ultimo) == len(tamanhos):
            break
    itens, dirs = [], set()
    for caminho, tam in tamanhos.items():
        h, a, t = ultimo.get(caminho, ("", "", ""))
        itens.append({"p": caminho, "d": False, "s": tam, "r": h, "a": a, "t": t})
        partes = caminho.split("/")[:-1]
        for n in range(1, len(partes) + 1):
            dirs.add("/".join(partes[:n]))
    itens += [{"p": d, "d": True, "s": 0, "r": "", "a": "", "t": ""} for d in sorted(dirs)]
    with open(p, "w", encoding="utf-8") as f:
        json.dump({"head": head, "itens": itens}, f, ensure_ascii=False)
    print(f"[{repo}: {len(itens)} entradas indexadas]", file=sys.stderr)


def indexar(repo, forcar=False):
    if repo in GIT:
        return indexar_git(repo, forcar)
    p = index_path(repo)
    if not forcar and os.path.exists(p) and time.time() - os.path.getmtime(p) < INDEX_TTL_DIAS * 86400:
        return
    print(f"[indexando {repo}: {REPOS[repo]} - pode levar ~1 min]", file=sys.stderr)
    raw = svn("list", "-R", "--xml", REPOS[repo], binary=True)
    itens = []
    for e in ET.fromstring(raw).iter("entry"):
        c = e.find("commit")
        itens.append({
            "p": e.find("name").text,
            "d": e.get("kind") == "dir",
            "s": int((e.find("size").text if e.find("size") is not None else 0) or 0),
            "r": int(c.get("revision")) if c is not None else 0,
            "a": (c.findtext("author") or "") if c is not None else "",
            "t": (c.findtext("date") or "")[:10] if c is not None else "",
        })
    os.makedirs(CACHE, exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(itens, f, ensure_ascii=False)
    print(f"[{repo}: {len(itens)} entradas indexadas]", file=sys.stderr)


def carregar(repo):
    indexar(repo)
    with open(index_path(repo), encoding="utf-8") as f:
        dados = json.load(f)
    return dados["itens"] if isinstance(dados, dict) else dados


def na_pasta(item, pasta):
    return not pasta or norm(item["p"]).startswith(norm(pasta.strip("/")) + "/") or norm(item["p"]) == norm(pasta.strip("/"))


# ---------------------------------------------------------------- extração

def _xml_texto(xml, par_tag, tab_tag, drop_tags=()):
    for t in drop_tags:
        xml = re.sub(rf"<{t}\b[^>]*>.*?</{t}>", "", xml, flags=re.S)
    xml = re.sub(rf"</{par_tag}>", "\n", xml)
    xml = re.sub(rf"<{tab_tag}\s*/>", "\t", xml)
    return html.unescape(re.sub(r"<[^>]+>", "", xml))


def extrair(nome, dados):
    ext = os.path.splitext(nome)[1].lower()
    try:
        if ext in (".docx", ".docm"):
            z = zipfile.ZipFile(io.BytesIO(dados))
            partes = ["word/document.xml"] + sorted(n for n in z.namelist() if re.match(r"word/(header|footer)\d*\.xml", n))
            return "\n".join(_xml_texto(z.read(n).decode("utf-8", "replace"), "w:p", "w:tab", ("w:instrText",))
                             for n in partes if n in z.namelist())
        if ext in (".odt", ".ods"):
            z = zipfile.ZipFile(io.BytesIO(dados))
            x = z.read("content.xml").decode("utf-8", "replace")
            x = re.sub(r"</table:table-cell>", "\t", x)
            x = re.sub(r"</table:table-row>", "\n", x)
            return _xml_texto(x, "text:p", "text:tab")
        if ext == ".xlsx":
            z = zipfile.ZipFile(io.BytesIO(dados))
            if "xl/sharedStrings.xml" in z.namelist():
                return _xml_texto(z.read("xl/sharedStrings.xml").decode("utf-8", "replace"), "si", "_none_")
            return ""
        if ext == ".rtf":
            t = dados.decode("cp1252", "replace")
            t = re.sub(r"\\'([0-9a-f]{2})", lambda m: bytes([int(m.group(1), 16)]).decode("cp1252", "replace"), t)
            t = re.sub(r"\\par[d]?\b", "\n", t)
            t = re.sub(r"\{\\\*[^{}]*\}|\\[a-z]+-?\d* ?|[{}]", "", t)
            return t
        if ext in (".txt", ".md", ".eml", ".htm", ".html"):
            for enc in ("utf-8", "cp1252"):
                try:
                    t = dados.decode(enc)
                    break
                except UnicodeDecodeError:
                    continue
            if ext in (".htm", ".html"):
                t = html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style).*?</\1>", "", t)))
            return t
        if ext == ".pdf":
            try:
                import pypdf  # opcional
            except ImportError:
                return "[PDF: instale `pip install pypdf` para extrair texto, ou abra o arquivo manualmente]"
            return "\n".join(p.extract_text() or "" for p in pypdf.PdfReader(io.BytesIO(dados)).pages)
        if ext in (".doc", ".xls"):
            # Binário OLE: best-effort - sequências legíveis em UTF-16LE.
            runs = re.findall(rb"(?:[\x20-\x7e\xa0-\xff]\x00){6,}", dados)
            return "[extração aproximada de arquivo binário]\n" + "\n".join(r.decode("utf-16le", "replace") for r in runs)
    except (zipfile.BadZipFile, KeyError) as e:
        return f"[falha ao extrair texto: {e}]"
    return f"[tipo {ext} não suportado para extração de texto]"


def limpar(t):
    t = re.sub(r"MERGEFIELD \S+|TOC \\o \"[^\"]*\" \\h", "", t)
    t = re.sub(r"[ \t\u2006\xa0]+", " ", t)
    return re.sub(r"\n\s*\n+", "\n\n", t).strip()


def obter_texto(repo, caminho, rev=None):
    if rev is None:
        rev = next((i["r"] for i in carregar(repo) if i["p"] == caminho), None)
    chave = hashlib.sha1(f"{REPOS[repo]}|{caminho}|{rev}".encode()).hexdigest()
    cp = os.path.join(CACHE, "txt", chave + ".txt")
    if rev and os.path.exists(cp):
        with open(cp, encoding="utf-8") as f:
            return f.read()
    if repo in GIT:
        bruto = git(repo, "cat-file", "--filters", f"HEAD:{caminho}", binary=True)
    else:
        bruto = svn("cat", url_de(repo, caminho), binary=True)
    texto = limpar(extrair(caminho, bruto))
    if rev:
        os.makedirs(os.path.dirname(cp), exist_ok=True)
        with open(cp, "w", encoding="utf-8") as f:
            f.write(texto)
    return texto


# ---------------------------------------------------------------- comandos

def cmd_indexar(a):
    for r in repos_sel(a.repo):
        indexar(r, forcar=a.forcar)


def cmd_arvore(a):
    for r in repos_sel(a.repo):
        base = a.pasta.strip("/") if a.pasta else ""
        nivel_base = base.count("/") + 1 if base else 0
        print(f"## {r} - {origem(r)} /{base}")
        for i in carregar(r):
            if i["d"] and na_pasta(i, base) and i["p"] != base:
                prof = i["p"].count("/") + 1 - nivel_base
                if prof <= a.profundidade:
                    print("  " * (prof - 1) + i["p"].rsplit("/", 1)[-1] + "/")


def cmd_buscar(a):
    termos = [norm(t) for t in a.termos]
    achados = []
    for r in repos_sel(a.repo):
        for i in carregar(r):
            if i["d"] or not na_pasta(i, a.pasta):
                continue
            if not a.todos_tipos and os.path.splitext(i["p"])[1].lower() not in DOC_EXTS:
                continue
            n = norm(i["p"])
            if all(t in n for t in termos):
                nome = norm(i["p"].rsplit("/", 1)[-1])
                score = sum(t in nome for t in termos) * 3
                score += 2 if re.search(r"\.(reg|fun|rnf)\b|_(rn|atrib)_", nome) else 0
                score -= 3 if re.search(r"antig|obsolet|old\b|backup", n) else 0
                achados.append((score, i["t"], r, i))
    achados.sort(key=lambda x: (x[0], x[1]), reverse=True)
    if not achados:
        print("Nenhum documento encontrado. Tente sinônimos, menos termos, ou `arvore` para navegar.")
    for score, _, r, i in achados[:a.limite]:
        print(f"{r}:{i['p']}\t({fmt_rev(i)} {i['t']} {i['a']})")
    if len(achados) > a.limite:
        print(f"... +{len(achados) - a.limite} resultados (use --limite ou refine os termos)")


def cmd_ler(a):
    repo, caminho = parse_ref(a.ref)
    t = obter_texto(repo, caminho)
    print(f"# {repo}:{caminho}\n# URL: {url_de(repo, caminho)}")
    if repo in GIT:
        print("# Local: " + os.path.join(GIT[repo]["dir"], *caminho.split("/")))
    print()
    print(t[:a.max] + (f"\n\n[... truncado em {a.max} caracteres de {len(t)}; use --max]" if len(t) > a.max else ""))


def cmd_conteudo(a):
    termos = [norm(t) for t in a.termos]
    alvos = []
    for r in repos_sel(a.repo):
        alvos += [(r, i) for i in carregar(r) if not i["d"] and na_pasta(i, a.pasta)
                  and os.path.splitext(i["p"])[1].lower() in DOC_EXTS - {".pdf", ".doc", ".xls"}]
    if not alvos:
        raise SystemExit("Nenhum documento legível sob essa pasta.")
    if len(alvos) > a.max_docs:
        print(f"[{len(alvos)} documentos na pasta; lendo só os {a.max_docs} mais recentes - refine --pasta ou aumente --max-docs]")
        alvos = sorted(alvos, key=lambda x: x[1]["t"], reverse=True)[:a.max_docs]

    def um(alvo):
        r, i = alvo
        try:
            return r, i, obter_texto(r, i["p"], i["r"])
        except SystemExit as e:
            return r, i, f"[erro: {e}]"

    hits = 0
    with concurrent.futures.ThreadPoolExecutor(8) as ex:
        for r, i, texto in ex.map(um, alvos):
            nt = norm(texto)
            if not all(t in nt for t in termos):
                continue
            hits += 1
            print(f"\n== {r}:{i['p']}  ({fmt_rev(i)} {i['t']})")
            pos = nt.find(termos[0])
            for _ in range(3):
                if pos < 0:
                    break
                ini, fim = max(0, pos - a.contexto), pos + a.contexto
                print("   ..." + texto[ini:fim].replace("\n", " ") + "...")
                pos = nt.find(termos[0], fim)
    print(f"\n[{hits} documento(s) contêm todos os termos, de {len(alvos)} lidos]")


def cmd_historico(a):
    repo, caminho = parse_ref(a.ref)
    if repo in GIT:
        exigir_clone(repo)
        raw = git(repo, "log", "--follow", "-n", str(a.limite), "--date=short",
                  "--format=%h%x09%an%x09%ad%x09%B%x00", "--", caminho)
        for bloco in filter(str.strip, raw.split("\x00")):
            h, autor, data, msg = bloco.strip("\n").split("\t", 3)
            svnrev = re.search(r"git-svn-id: \S+@(\d+)", msg)
            msg = " ".join(re.sub(r"git-svn-id: \S+ \S+", "", msg).split())
            print(f"@{h}{f' (svn r{svnrev.group(1)})' if svnrev else ''} | {autor} | {data} | {msg}")
        return
    raw = svn("log", "--xml", "-l", str(a.limite), url_de(repo, caminho), binary=True)
    for e in ET.fromstring(raw).iter("logentry"):
        msg = " ".join((e.findtext("msg") or "").split())
        print(f"r{e.get('revision')} | {e.findtext('author')} | {(e.findtext('date') or '')[:10]} | {msg}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = p.add_subparsers(dest="cmd", required=True)
    if not {"-h", "--help"} & set(sys.argv[1:]):
        carregar_config()
    rp = dict(choices=[*REPOS, "todos"], default="todos")

    x = s.add_parser("indexar"); x.add_argument("--repo", **rp); x.add_argument("--forcar", action="store_true"); x.set_defaults(f=cmd_indexar)
    x = s.add_parser("arvore"); x.add_argument("--repo", **rp); x.add_argument("--pasta", default=""); x.add_argument("--profundidade", type=int, default=1); x.set_defaults(f=cmd_arvore)
    x = s.add_parser("buscar"); x.add_argument("termos", nargs="+"); x.add_argument("--repo", **rp); x.add_argument("--pasta", default="")
    x.add_argument("--limite", type=int, default=30); x.add_argument("--todos-tipos", action="store_true"); x.set_defaults(f=cmd_buscar)
    x = s.add_parser("ler"); x.add_argument("ref"); x.add_argument("--max", type=int, default=20000); x.set_defaults(f=cmd_ler)
    x = s.add_parser("conteudo"); x.add_argument("termos", nargs="+"); x.add_argument("--pasta", required=True); x.add_argument("--repo", **rp)
    x.add_argument("--max-docs", type=int, default=80); x.add_argument("--contexto", type=int, default=200); x.set_defaults(f=cmd_conteudo)
    x = s.add_parser("historico"); x.add_argument("ref"); x.add_argument("--limite", type=int, default=10); x.set_defaults(f=cmd_historico)

    a = p.parse_args()
    a.f(a)


if __name__ == "__main__":
    main()
