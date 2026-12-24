# Validar XML da API

Valida requests SOAP contra o WSDL/XSD e a documentação do serviço, antes de irem
para o SoapUI ou para o cliente. Também explica por que um request já enviado não gravou: um elemento fora da ordem do XSD
ou com o namespace errado é descartado em silêncio pelo WCF e o valor chega nulo.

## Quando usar
- O chamado traz o XML enviado à API, ou o usuário cola ou aponta um request ("validar XML", "conferir request").
- "Mandei pela API e o campo não gravou / veio nulo".
- Gerar o esqueleto mínimo de um request, ou cadastrar um serviço novo a partir da documentação e do WSDL.

Rode **antes** de buscar logs: campo fora de ordem ou namespace errado explica "não gravou" sem exception nenhuma.

## Comandos (só biblioteca padrão do Python)
XML colado no chat: grave em `chamados/<n>/req_<n>.xml` antes.

Sem `python` na máquina (só o `py` do Windows): troque `python` por `py -3` nos comandos.
```
python -I "<pasta desta skill>/scripts/validar_xml.py" --servico <id> --arquivo req.xml
python -I "<pasta desta skill>/scripts/validar_xml.py" --servico <id> --arquivo req.xml --reordenar req_reordenado.xml
python -I "<pasta desta skill>/scripts/validar_xml.py" --servico <id> --esqueleto novo_request.xml
python -I "<pasta desta skill>/scripts/validar_xml.py" --listar-soapui <projeto.xml>
python -I "<pasta desta skill>/scripts/validar_xml.py" --servico <id> --soapui <projeto.xml> --request "Request 2" --operacao Salvar
```

- Serviços cadastrados: `servicos/README.md`. Só existe o de exemplo, ou falta o do chamado? Cadastre antes, com o WSDL e a
  documentação (passo a passo em `guia.md`): são dois arquivos e um comando. Escolha a versão pelo **endpoint de destino**, não pelo XML.
- Projetos SoapUI guardam usuário e senha da API no Header: o validador mascara os cabeçalhos. Nunca leia nem cite o Header
  desses arquivos por outros meios.

## Resposta
1. Veredito: `NÃO ENVIAR` (há ERRO), `PODE ENVIAR - revisar avisos` ou `OK`.
2. Erros agrupados por causa (não linha a linha), com linha e caminho dos casos relevantes.
3. Campos que seriam ignorados em silêncio (fora de ordem, namespace ou nome errado), à parte.
4. Avisos e notas das regras; enums traduzidos (`Situacao = 1 -> FATURADO`).

## Regras
- **Nunca envie o request à API**: `Salvar` cria ou atualiza dados reais, inclusive em HML. Quem envia é o usuário.
- Correção automática só a de ordem (`--reordenar`). Correção de valor vai num arquivo novo na pasta do chamado, com um
  comentário no topo listando cada alteração; nunca invente valores de negócio (use `PREENCHER` e diga de onde tirar).
- Revalide o arquivo corrigido.

Verificações em detalhe, cadastro de serviço novo, manutenção e limitações: `guia.md` (ao lado).
