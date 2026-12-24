# Comparar extrações

Lê a planilha que o DBA devolveu e compara duas extrações do mesmo SELECT: a de produção e a da base de simulação. Serve
para provar que a simulação tem os mesmos dados antes de reproduzir o caso, e para achar o que mudou entre duas datas.
Nunca conecta em banco.

## Quando usar
- O DBA devolveu uma planilha grande: `ler` mostra abas, colunas e contagens, e avisa se o resultado veio cortado.
- Antes de reproduzir o problema numa cópia dos dados: simulação sem paridade não prova nada sobre a produção.
- Antes e depois de uma correção de dado: só pode ter mudado o que o script previa.

## Ordem fixa
1. **Extração (produção):** você escreve o SELECT (skill `sql-de-suporte`, rótulo `EXTRAÇÃO`), o DBA executa.
2. **Leitura:** `ler`. Resultado cortado ou aba vazia: peça de novo, com um período menor.
3. **Carga na base de simulação:** quem faz é o usuário, com a ferramenta dele e com os dados pessoais mascarados.
4. **Mesma extração na simulação**, com o mesmo SELECT e os mesmos parâmetros.
5. **Paridade:** `comparar`. Só então reproduza a ação na tela e compare o resultado.

## Comandos (só biblioteca padrão do Python)
Sem `python` na máquina (só o `py` do Windows): troque `python` por `py -3` nos comandos.
```
python -I "<pasta desta skill>/comparar.py" ler <arquivo.xlsx> --saida chamados/<n>/dados
python -I "<pasta desta skill>/comparar.py" comparar <producao.xlsx> <simulacao.xlsx> --chave Id --saida chamados/<n>/paridade
python -I "<pasta desta skill>/comparar.py" comparar <producao.xlsx> <simulacao.xlsx> --chave Pedido:Id --chave Item:PedidoId,Sequencia
       --ignorar DataDaCarga --previstas Nome,Email --depara <ids.csv> --saida <pasta>
```

- Formatos: `.xlsx`, `.ods` e `.csv` (separador detectado). As abas casam pelo nome; os registros, pela chave.
- `--chave`: coluna ou colunas que identificam o registro. `ABA:COL` vale só para aquela aba. Sem chave, compara a linha
  inteira e não diz qual coluna mudou.
- `--ignorar`: colunas fora da comparação (data da carga, usuário que gravou).
- `--previstas`: colunas que a carga muda de propósito (nome e e-mail mascarados). Aparecem à parte, não contam como erro.
- `--depara`: arquivo com duas colunas, o valor em produção e o da simulação, quando a carga troca os ids.
  Na chave vale sempre; nas outras colunas, o valor trocado e o original contam como iguais.
- `--linha-cabecalho N`: quando o cabeçalho não está na primeira linha.
- Código de saída 1 quando há diferença real ou aba de produção sem par; 2 em erro.

## Como ler o resultado
- `resumo.md` traz a contagem por aba e as colunas que mais diferem; `diferencas.csv`, cada registro e coluna.
- **IGUAL:** a base de simulação serve para reproduzir. Diga quantos registros foram comparados e em quais abas.
- **DIFERENTE:** explique cada diferença antes de simular (carga incompleta, dado que mudou depois da extração, regra da
  carga que faltou em `--previstas`). Não marque como prevista uma coluna só para o resultado ficar verde.

## Limites
- `NULL` e vazio contam como iguais: a maioria das planilhas não guarda a diferença. Se ela importa, traga no SELECT uma
  coluna com `CASE WHEN x IS NULL THEN 1 ELSE 0 END`.
- Data e número com formato diferente em cada lado (`.xlsx` de um, `.csv` do outro) aparecem como diferença: extraia os
  dois no mesmo formato.

## Regras
- Grave tudo na pasta do chamado (`chamados/<n>/`), nunca no código. A planilha pode ter dado pessoal: não cole linhas no
  chamado nem no PR, cite contagens e nomes de coluna.
- Na resposta, separe o que os dados mostram do que você concluiu.
