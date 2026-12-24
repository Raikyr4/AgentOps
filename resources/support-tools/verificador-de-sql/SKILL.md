# Verificador de SQL

Confere um script T-SQL de suporte antes de ele ir para o DBA. A ferramenta do DBA roda o arquivo inteiro como um lote:
um erro derruba todas as seções. Por isso o script só sai daqui sem ERRO.

## Quando usar
- Sempre antes de entregar um `.sql` ao DBA: leitura, execução ou extração.
- De novo depois de cada correção no script.

## Como rodar
Na pasta do repositório do produto (a conversa já roda nela):

Sem `python` na máquina (só o `py` do Windows): troque `python` por `py -3` nos comandos.
```
python -I "<pasta desta skill>/verificar_sql.py" <arquivo.sql> [outro.sql] [--base <nome>] [--esquema <pasta>]
```

- `--base`: uma das bases do `config.json`. Sem ela, sai do cabeçalho do script (`Base: <nome>`); senão, vale a primeira.
- `--esquema`: pasta com os scripts de banco (CREATE/ALTER TABLE, migrações em `.sql`), no lugar das do `config.json`.
  Também vale a variável `VERIFICAR_SQL_ESQUEMA`. Sem os scripts, a checagem de tabela e coluna fica de fora e o
  relatório avisa; as outras continuam.
- Código de saída 1 quando há ERRO.

## O que ele confere
- **ERRO (não entregar):** GO, LIMIT, NVL, ROWNUM, `::`, ILIKE, DATE_TRUNC; subconsulta ou agregação dentro de
  COUNT/SUM/MAX/MIN/AVG; DECLARE repetido; LEITURA que altera dados (inclusive em @tabela ou #temp); EXECUÇÃO sem `Cliente:`,
  `Ambiente:` ou `Justificativa:` no cabeçalho, backup BKP_, BEGIN TRAN, COMMIT, ROLLBACK, @@ROWCOUNT ou RAISERROR/THROW,
  ou com "PREENCHER"; script sem o rótulo LEITURA, EXECUÇÃO (altera dados) ou EXTRAÇÃO no cabeçalho.
- **AVISO (conferir):** #temp com nome genérico (use um prefixo exclusivo, como `#S1_<nome>`); coluna de
  `colunas_texto` em LEFT, SUBSTRING ou UPPER sem CAST; tabela ou coluna que não aparece nos scripts de banco da base (risco de "Invalid column name").

## Configuração da equipe
`config.json` (ao lado) começa vazio. Preencha uma vez, com as pastas relativas à raiz do repositório:
```json
{
  "bases": { "principal": ["banco/scripts"], "admin": ["banco/admin"] },
  "prefixos": ["VND_"],
  "colunas_texto": ["Observacao"]
}
```
- `prefixos`: só as tabelas que começam assim são conferidas. Vazio: todas.
- `colunas_texto`: colunas TEXT/NTEXT do sistema, que pedem CAST.

O verificador entende T-SQL (SQL Server). Em outro banco, siga os dialetos da skill `sql-de-suporte` e não use esta.

## Colunas confirmadas
`colunas_confirmadas.txt` (ao lado) lista tabelas e colunas que existem no banco real dos clientes mas não nos scripts
do repositório. O verificador não avisa sobre elas. Uma por linha: `NOME  # tabela, chamado e data da evidência`.
- Só acrescente com evidência: resultado devolvido pelo DBA ou script executado com sucesso. Nunca por suposição.
- Sem nome de cliente no comentário: a tabela, o chamado e a data bastam.
- Os dois arquivos vão junto no Enviar: a equipe inteira passa a contar com eles.

## Resultado esperado
Na entrega do script, diga que ele passou no verificador (0 erro) e liste os avisos que ficaram, com o porquê de cada um.
