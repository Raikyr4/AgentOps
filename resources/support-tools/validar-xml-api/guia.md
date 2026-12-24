# Validar XML da API: detalhes

Nos comandos, `S` é a pasta desta skill (o caminho vem nas instruções do agente).

## Por que o WSDL manda, e não só a documentação
- **Ordem dos elementos:** o `DataContractSerializer` do WCF lê os campos na ordem do XSD (`DataMember Order`, com os
  campos da classe base primeiro; não é alfabética). Um elemento fora de ordem é ignorado sem erro e o valor chega nulo. É a
  causa mais comum de "mandei e não gravou".
- **Namespace:** um elemento com o nome certo e o namespace errado também é ignorado em silêncio. Um request V1 enviado ao
  endpoint V2 (`urn:acme:api:v1` x `urn:acme:api:v2`) cai nesse caso.
- **Enums costumam sair como `xsd:int`** no WSDL. Os valores válidos ficam só no código, por isso existe `dados/enums.json`, extraído do
  código local.
- A documentação do serviço acrescenta o que o XSD não diz: **Obrigatório**, `Valores permitidos: <enum>`, formatos e regras
  escritas em texto livre (essas vão para `regras.json`).

## Estrutura
```
scripts/
  validar_xml.py        valida, reordena, gera esqueleto e lê projetos SoapUI
  preparar_servico.py   WSDL + documentação -> servicos/<id>/modelo.json (+ divergências doc x WSDL)
  extrair_enums.py      código C# local -> dados/enums.json
  xmltree.py            parser que preserva prefixos, comentários e número de linha
servicos/<id>/          um por serviço e versão (ex.: pedidos-v1)
  documentacao.md       cópia da documentação
  servico.wsdl          WSDL em cache (HML)
  modelo.json           gerado; não editar à mão
  regras.json           regras condicionais curadas (editar à mão)
servicos/README.md      catálogo dos serviços cadastrados
dados/enums.json        gerado por extrair_enums.py
dados/enums_manual.json valores de enum preenchidos à mão (sobrescrevem os extraídos)
```

## Identificar o serviço
O serviço sai do elemento da operação (`<v2:Salvar>`), do namespace (`urn:acme:api:v2`), do `soapAction` ou do endpoint do
SoapUI. Se a versão do XML diferir da escolhida, o primeiro erro do relatório aponta a troca. Um XML V1 que o cliente vai
mandar para a URL V2 deve ser validado com o serviço da V2.

## O que é verificado
| Severidade | Verificação |
|---|---|
| ERRO | XML mal formado, envelope SOAP 1.1/1.2 errado, operação, namespace ou versão errados |
| ERRO | elemento inexistente no tipo (com sugestão de nome parecido) ou com namespace errado (o WCF ignora) |
| ERRO | elemento fora da ordem do XSD (o WCF descarta) e elemento repetido onde só cabe 1 |
| ERRO | obrigatório pela doc ausente (dentro de um pai presente), `xsi:nil` em obrigatório |
| ERRO | valor vazio em int, decimal, data ou boolean (falha de desserialização) |
| ERRO | `?` do template do SoapUI, `PREENCHER`, `TODO`, `${prop}` |
| ERRO | tipo e formato: int, boolean (`1/0/true/false`, minúsculo), decimal com vírgula, data fora de `yyyy-MM-dd` ou inexistente |
| ERRO | CPF/CNPJ com DV inválido, PIS inválido, CEP fora de 8 dígitos, e-mail malformado |
| AVISO | enum fora da tabela local (a fonte é o código local, que pode divergir da API), string vazia, CPF com pontuação, obrigatório "apenas para cadastro" |
| ERRO/AVISO/INFO | regras de `servicos/<id>/regras.json` |

A seção "Enums informados" traduz cada código: use as traduções na resposta, elas mostram o que o cliente de fato pediu.
Enum sem tabela local que influencia o caso: diga que não foi verificado.

## XML corrigido
- Fora de ordem: `--reordenar` (a única correção automática, porque não muda valores).
- Correções de valor: grave `xml_corrigido_<servico>_<n>.xml` na pasta do chamado, com um comentário no topo listando cada
  alteração `[n]` e a justificativa. Nunca invente valores de negócio (códigos, documentos, datas, valores): use `PREENCHER` e explique de onde tirar.
- Revalide: só podem sobrar os `PREENCHER` intencionais.
- No SoapUI, `Alt+V` (Validate) confere o XSD e complementa a validação, mas não verifica obrigatoriedade da doc, enums,
  placeholders nem documentos.

## Cadastrar um serviço novo (ou outra versão)
1. Peça a documentação em markdown (mesmo formato de `servicos/exemplo-pedidos/documentacao.md`: tabelas
   `| Propriedades | Tipo | Descrição |`) e a URL do WSDL, de preferência HML (`https://hml.exemplo.com/v1/ServicoDeX?wsdl`).
   Sem doc, o modelo sai só do WSDL: valida estrutura, ordem e tipos, mas não obrigatoriedade nem enums.
2. `python -I S/scripts/preparar_servico.py --servico <id> --wsdl <url> --doc <doc.md>` e leia as divergências doc x WSDL
   que ele imprime. Campo documentado que não existe no WSDL costuma ser erro da doc: reporte ao usuário.
3. `python -I S/scripts/extrair_enums.py <pasta do código da API> [outras pastas]` (código C#). Ele lista os enums que ficaram sem valores.
4. Crie `servicos/<id>/regras.json` a partir das frases da doc do tipo "obrigatório para X", "somente quando Y" e "deve ser
   informado quando Z", e de lições de chamados. Formato e tipos (`exige`, `proibe`, `regex`, `iguais`, `data_ordem`,
   `nota`; `contexto: "**/ItemDoPedido"` aplica a toda ocorrência) em `servicos/exemplo-pedidos/regras.json`. `parametro` (no topo
   ou na regra) limita a regra às operações cujo parâmetro tem aquele nome. Teste os caminhos. Se outra versão usa os mesmos
   DTOs (compare os modelos), reaproveite a doc e as regras e registre no README.
5. Acrescente a linha em `servicos/README.md`.

## Manutenção
- Nova release da API: `preparar_servico.py --servico <id> --atualizar-wsdl` e compare as divergências.
- Enum sem tabela local: preencha `dados/enums_manual.json`
  (`{"SituacaoDoPedido": {"valores": {"ABERTO": 0, "FATURADO": 1}, "fonte": "documentação de X"}}`). Confirme os valores com o
  usuário ou pegue do WSDL de outro serviço que exponha o enum. Não chute.
- Lição nova de chamado (ex.: campo que vira obrigatório por configuração): acrescente uma regra com `origem: "chamado NNNNNN"`.
- Os arquivos desta skill vão junto no Enviar: a equipe inteira recebe o serviço e as regras novas.

## Na análise do chamado
- Se o XML estiver estruturalmente certo e a API devolver erro de negócio (código inexistente, cadastro bloqueado), siga
  com os logs (`logs_buscar`) e o método de stack trace e de código da skill `analise-de-chamado`.
- Conferir se códigos (cliente, produto, empresa) existem no banco está fora do validador: só se o usuário
  pedir, por SQL de leitura da skill `sql-de-suporte`.

## Limitações conhecidas
- As mensagens descrevem o comportamento do WCF (.NET), que descarta em silêncio o que não reconhece. Outras pilhas (Java, PHP)
  costumam recusar o request com erro: os achados continuam valendo, o efeito é que muda.
- Regras de negócio do servidor (cadastros existentes, configuração, licenciamento) só são pegas quando estão em
  `regras.json`.
- Enums vêm do código local (API e proxies `Reference.cs`). Um enum homônimo de outro produto pode divergir do da API,
  por isso valor fora da tabela é AVISO, não ERRO.
- `xsd:dateTime` aceita `yyyy-MM-dd` (o WCF faz parse em RoundtripKind), como a doc pede.
