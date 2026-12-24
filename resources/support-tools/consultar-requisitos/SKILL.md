# Consultar requisitos

Traz para a análise a fonte da verdade do comportamento esperado: o documento de requisito que diz como o módulo deve
funcionar. Os logs dizem o que aconteceu, o código diz o que o sistema faz, o requisito diz o que ele deveria fazer. Sem
ele, "é bug" contra "comportamento esperado" vira opinião.

Não faz a análise de código (método de código e de stack trace da `analise-de-chamado`) nem o veredito (classificação da
`analise-de-chamado`): entrega a regra documentada, com citação. Quem confronta é quem chamou.

## Repositórios
Os repositórios da equipe ficam em `repositorios.json` (ao lado), que começa vazio. Preencha uma vez; o arquivo vai junto no
Enviar e vale para todos:
```json
{
  "repositorios": [
    { "nome": "produto", "tipo": "git", "pasta": "~/requisitos-produto", "url": "https://github.com/acme/requisitos", "web": "https://github.com/acme/requisitos/blob/main" },
    { "nome": "legado", "tipo": "svn", "url": "svn://servidor/requisitos" }
  ]
}
```

- **git:** lido de um clone local. `pasta` aceita `~` e variáveis de ambiente; quem clonou em outro lugar define
  `REQUISITOS_<NOME>` (ex.: `REQUISITOS_PRODUTO`) só na própria máquina. O script faz `git pull --ff-only` uma vez por dia e
  reindexa quando o HEAD muda. No Windows, com caminhos longos: `git -c core.longpaths=true clone <url> <pasta>`.
- **svn:** **nunca faça checkout** de um repositório grande. O script indexa só os caminhos (cache de 7 dias) e baixa sob
  demanda os documentos lidos, com cache por revisão em `%LOCALAPPDATA%\agentops\requisitos` (`~/.cache` fora do Windows).
- Nada de usuário, senha ou token no arquivo: o acesso é o do `git` e do `svn` da máquina.
- Qual produto está em qual pasta: `pastas.md` (ao lado). Leia antes de buscar.
- Sem nenhum repositório cadastrado: declare "requisito não consultado" e siga, com a confiança reduzida.

## Comandos
Sem `python` na máquina (só o `py` do Windows): troque `python` por `py -3` nos comandos.
```
python -I "<pasta desta skill>/scripts/requisitos.py" arvore   --repo produto --pasta "Vendas" --profundidade 1
python -I "<pasta desta skill>/scripts/requisitos.py" buscar   cancelar pedido --repo produto --pasta Vendas
python -I "<pasta desta skill>/scripts/requisitos.py" ler      "produto:Vendas/Cancelar pedido.docx" --max 30000
python -I "<pasta desta skill>/scripts/requisitos.py" conteudo "prazo de estorno" --pasta Vendas --repo produto
python -I "<pasta desta skill>/scripts/requisitos.py" historico "produto:Vendas/Cancelar pedido.docx"
python -I "<pasta desta skill>/scripts/requisitos.py" indexar  --forcar
```

- Termos ignoram maiúsculas e acentos (`rescisao` acha "Rescisão"); em `buscar`, todos os termos precisam estar no caminho.
- `conteudo` lê no máximo 80 documentos (os mais recentes): sempre restrinja com `--pasta`.
- Referências são `REPO:CAMINHO`, como o `buscar` imprime. `r1234` é revisão SVN; `@abc12345` é commit Git.
- `.pdf` precisa de `pypdf`; `.doc` e `.xls` binários têm extração aproximada: se o texto vier ruim, passe o caminho ao analista.

## Fluxo
1. Escolha o repositório e a pasta pelo produto (`pastas.md`). Produto documentado em mais de um repositório: comece pelo da
   linha do cliente; sem saber a versão dele, consulte os dois e aponte se divergem.
2. Localize com `buscar` usando o termo de domínio do chamado (tela, processo, relatório). Sem resultado: `arvore` na pasta
   do produto, depois `conteudo` com o termo.
3. Leia primeiro o documento de regras de negócio, depois o de campos e atributos se a dúvida é de validação. Leia a parte
   relevante inteira: regras costumam ter exceções e exemplos mais abaixo.
4. Extraia a regra aplicável ao cenário, com citação literal curta e o identificador, se houver (`RN-29`).
5. Confira a vigência com `historico`: última alteração e o item associado. Se a regra mudou depois da versão do cliente,
   isso pesa no veredito.

Convenções dos nomes dos documentos e o formato da resposta: `guia.md` (ao lado).

## Regras
- Cite sempre o documento e o ID da regra. O que você deduziu não vira regra: se o requisito não cobre o cenário, diga
  "requisito não cobre".
- Requisito ausente não é evidência de bug nem de não-bug: declare a lacuna.
- Requisito e código divergentes: reporte os dois lados com citação (documento e `arquivo:linha`).
- Só leitura: nunca `svn commit`, `svn lock`, `svn delete`, nem commit, push ou edição no clone de requisitos.
- Falhou o `git pull`: o script avisa e usa o clone como está; informe a data do último commit local. Falhou o `svn` por
  autenticação ou rede: declare como bloqueio e siga sem o requisito, com a confiança reduzida.
