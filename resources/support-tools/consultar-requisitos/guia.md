# Consultar requisitos: convenções e resposta

## Convenções dos documentos
A equipe ajusta esta tabela aos nomes que usa. O `buscar` dá preferência a nomes com `.REG.`, `.FUN`, `.RNF.`, `_RN_` ou
`_ATRIB_` e deixa por último o que tem `antiga`, `obsoleto`, `old` ou `backup` no caminho.

| No nome | O que costuma ser |
|---|---|
| Regra de negócio (`RN`, `REG`) | A regra em si: a mais útil para o veredito |
| Especificação funcional (`FUN`) | O que a funcionalidade faz, com os fluxos |
| Atributos (`ATRIB`) | Campos de tela ou relatório: domínio, obrigatoriedade, origem |
| Requisito não funcional (`RNF`) | Desempenho, segurança, auditoria, capacidade |
| `Antiga`, `Obsoleto` | Desatualizado: só use se não houver versão vigente, e avise |

O histórico costuma trazer o número do item na mensagem do commit: use para ligar a regra a quem a criou ou alterou, cruzar
com o `git log` do código (`--grep "<item>"`) e com a data de início do problema relatado.

## Formato da resposta
```
Requisitos consultados

Produto / linha:     [produto] / [repositório]
Pasta pesquisada:    [repo:caminho]

Regra(s) aplicável(is):
  - [ID, ex.: RN-29 - título]
    Documento: [repo:caminho] (r[rev], [data], item [n] se houver)
    Diz: "[citação literal curta da regra]"
    Aplicação ao caso: [o que a regra determina para o cenário do chamado]

Comportamento esperado (síntese): [1 a 3 frases]

Divergências / lacunas:
  - [regra ambígua, ausente, conflitante entre repositórios, documento antigo...]

Confiança: [Alta: regra explícita para o cenário | Média: regra geral, cenário inferido | Baixa: nenhum requisito específico]
```
