"""Arvore XML leve (somente stdlib) que preserva: prefixos originais, declaracoes
xmlns, comentarios, CDATA como texto e numero de linha de cada elemento.

Usada tanto para ler WSDL/XSD quanto para validar e reescrever requests SOAP.
ElementTree nao serve aqui: perde prefixos, comentarios e linhas.
"""
from __future__ import annotations

import xml.parsers.expat
from xml.sax.saxutils import escape, quoteattr

XSI = "http://www.w3.org/2001/XMLSchema-instance"


class Comentario:
    __slots__ = ("texto", "linha")

    def __init__(self, texto: str, linha: int):
        self.texto = texto
        self.linha = linha


class No:
    __slots__ = ("tag", "attrs", "filhos", "texto", "linha", "nsmap", "pai", "ns", "local")

    def __init__(self, tag, attrs, linha, nsmap, pai):
        self.tag = tag
        self.attrs = attrs
        self.filhos: list = []
        self.texto = ""
        self.linha = linha
        self.nsmap = nsmap
        self.pai = pai
        prefixo, _, local = tag.rpartition(":")
        self.local = local
        self.ns = nsmap.get(prefixo, "")

    # ---- navegacao -------------------------------------------------------
    def elementos(self):
        return [f for f in self.filhos if isinstance(f, No)]

    def filho(self, local, ns=None):
        for f in self.elementos():
            if f.local == local and (ns is None or f.ns == ns):
                return f
        return None

    def todos(self, local=None, ns=None):
        """Descendentes (pre-ordem)."""
        for f in self.elementos():
            if (local is None or f.local == local) and (ns is None or f.ns == ns):
                yield f
            yield from f.todos(local, ns)

    def attr(self, local, ns=None):
        """Atributo por nome local (e namespace opcional)."""
        for k, v in self.attrs.items():
            p, _, l = k.rpartition(":")
            if l != local or k.startswith("xmlns"):
                continue
            if ns is None:
                return v
            if p and self.nsmap.get(p) == ns:
                return v
        return None

    def resolver_qname(self, valor: str):
        """'q1:Admissao' -> (ns, 'Admissao') usando o escopo deste elemento."""
        p, _, l = valor.rpartition(":")
        return self.nsmap.get(p, ""), l

    def is_nil(self):
        v = self.attr("nil", XSI)
        return v is not None and v.strip() in ("true", "1")

    def caminho(self):
        partes = []
        n = self
        while n is not None:
            partes.append(n.local)
            n = n.pai
        return "/".join(reversed(partes))

    def texto_limpo(self):
        return self.texto.strip()


def parse(conteudo: str | bytes) -> No:
    if isinstance(conteudo, str):
        dados = conteudo.encode("utf-8")
        # remove declaracao de encoding divergente (ja estamos em utf-8)
        if dados.startswith(b"<?xml"):
            fim = dados.find(b"?>")
            dados = b'<?xml version="1.0" encoding="utf-8"?>' + dados[fim + 2:]
    else:
        dados = conteudo
    p = xml.parsers.expat.ParserCreate()  # sem processamento de namespace: resolvemos nos mesmos
    p.buffer_text = True
    raiz = {"no": None}
    pilha: list[No] = []

    def start(tag, attrs):
        nsmap = dict(pilha[-1].nsmap) if pilha else {"xml": "http://www.w3.org/XML/1998/namespace"}
        for k, v in attrs.items():
            if k == "xmlns":
                nsmap[""] = v
            elif k.startswith("xmlns:"):
                nsmap[k[6:]] = v
        no = No(tag, attrs, p.CurrentLineNumber, nsmap, pilha[-1] if pilha else None)
        if pilha:
            pilha[-1].filhos.append(no)
        else:
            raiz["no"] = no
        pilha.append(no)

    def end(tag):
        pilha.pop()

    def chars(data):
        if pilha:
            pilha[-1].texto += data

    def comment(data):
        if pilha:
            pilha[-1].filhos.append(Comentario(data, p.CurrentLineNumber))

    p.StartElementHandler = start
    p.EndElementHandler = end
    p.CharacterDataHandler = chars
    p.CommentHandler = comment
    p.Parse(dados, True)
    return raiz["no"]


def serializar(no: No, nivel: int = 0, indent: str = "  ") -> str:
    """Serializa preservando prefixos/atributos/comentarios, reindentando."""
    pad = indent * nivel
    attrs = "".join(f" {k}={quoteattr(v)}" for k, v in no.attrs.items())
    elems = [f for f in no.filhos]
    if not elems:
        t = no.texto.strip()
        if t:
            return f"{pad}<{no.tag}{attrs}>{escape(t)}</{no.tag}>"
        return f"{pad}<{no.tag}{attrs}/>"
    linhas = [f"{pad}<{no.tag}{attrs}>"]
    for f in elems:
        if isinstance(f, Comentario):
            linhas.append(f"{pad}{indent}<!--{f.texto}-->")
        else:
            linhas.append(serializar(f, nivel + 1, indent))
    linhas.append(f"{pad}</{no.tag}>")
    return "\n".join(linhas)
