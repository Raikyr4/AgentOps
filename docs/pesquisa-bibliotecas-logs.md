# Pesquisa: bibliotecas para analisar os logs antes de exibir

Levantamento de dezembro de 2026 para a aba de Logs. A pergunta: alguma biblioteca de terceiros faz melhor do que o código de `src/core/logs/` em quatro frentes?

1. Agrupar erros parecidos.
2. Ler e normalizar stack traces.
3. Detectar anomalias e picos.
4. Classificar a severidade.

**Decisão: nenhuma dependência nova.**

- O código interno já cobre as quatro frentes. Em alguns pontos ele vai além das bibliotecas, como no stack de .NET em português.
- A severidade virou um classificador por regras em `src/shared/severity.ts`. Ele usa o nível do log, o tipo da exceção e a mensagem.
- Uma biblioteca pode entrar depois, se uma necessidade medida pedir. As candidatas estão no fim deste documento.

## Como os dados foram levantados

**Registro npm:** versão, data, licença, dependências, tamanho descompactado e campo `types` de cada pacote. Também os downloads da última semana pela API do npm, na semana até 15/12/2026.

**GitHub (pela API):**
- Data do último commit no branch padrão.
- Se o repositório está arquivado.
- A licença detectada.

**"Sem tipos declarados":** o package.json não tem o campo `types`. Os pacotes `@types/<nome>` não foram conferidos.

**Empacotamento:**
- O processo principal e o `logs-worker` são ESM, empacotados pelo electron-vite. Pacotes CJS e ESM funcionam nos dois.
- Não há `asarUnpack` configurado. Um addon nativo exigiria mudar o empacotamento e gerar um build por plataforma.

Critérios de cada tabela:

| critério | o que olha |
|---|---|
| Manutenção | Última versão, último commit e quem mantém. |
| Licença | Precisa permitir uso comercial. Licença LGPL, GPL ou ausente fica de fora. |
| Desempenho | Custo com grande volume, de dezenas de milhares de erros por dia a milhões de linhas no `logs.db`. |
| Esforço | Quanto do código atual muda para integrar. |
| Compatibilidade | Electron + Node 22, ESM ou CJS, roda numa worker thread e não tem binário nativo. |

## 1. Agrupamento de erros parecidos (fingerprint e deduplicação)

| opção | manutenção | licença | desempenho | esforço | compatibilidade | observação |
|---|---|---|---|---|---|---|
| @agentix-e/drain-ts 1.1.2 (12/2026) | Ativa, mas nova: criada em 07/2026, 1 mantenedor, sem estrelas. | MIT | Online, uma passada, árvore de profundidade fixa. O README fala em 120 mil a 380 mil logs/s. | Médio a alto | ESM, Node 22+, sem dependências. Roda em worker. | Implementação do algoritmo Drain, com máscaras, snapshot e `match()` só leitura. |
| drain3-js 1.1.0 (04/2026) | Incerta: 2 versões e nenhum repositório ligado no npm. | MIT (só no npm) | Mesmo algoritmo. Não verificado. | Médio a alto | ESM | API em lote. Sem código-fonte público para auditar. |
| talisman 1.1.6 (11/2026) | Ativa, com 86 issues abertas. | MIT | Métricas (Levenshtein, Jaccard) e agrupamento com blocking, canopy, leader e vp-tree, que evitam comparar todos os pares. | Médio | CJS, importável do ESM. 6 dependências JS. | Serve para sugerir a fusão de assinaturas quase iguais, não para gerar a chave. |
| fastest-levenshtein 1.0.16 (08/2022) | Parada, mas estável. | MIT | Rápida por par. Todos os pares custam O(N²) e ficam inviáveis sem blocking. | Baixo | CJS | Função pura, boa para comparar poucos candidatos. |
| lsh.ts 0.1.1 (12/2025) | Parada: 1 versão, 2 estrelas. | MIT | MinHash + LSH: busca aproximada de vizinhos, sub-linear. | Médio | ESM | Alternativas também pequenas: simhash-ts e minhash. |
| Interno: `signature.ts` | Interno | - | O(tamanho do stack) por documento. | - | Já roda no worker. | Exceção raiz + até 5 frames próprios. Sem stack, usa a mensagem sem valores variáveis. É a chave das contagens por hora. |

**Evitar:**
- string-similarity: deprecado no npm e arquivado no GitHub.
- @counterrealist/simhash: arquivado e sem licença no GitHub.
- @ananotherdeveloper/drain3js: MIT no npm, mas sem licença definida no GitHub.

**Recomendação: manter a assinatura interna.**
- O Drain é online e guarda estado: o modelo de uma mensagem muda conforme chegam outras.
- Do lado do AgentOps, a assinatura é a chave gravada no `logs.db`. Os detectores de erro novo, pico e regressão dependem dela.
- Usar o Drain como chave exigiria guardar o snapshot no worker e decidir o que fazer quando um modelo muda.
- O Drain só ajudaria nas mensagens sem stack, de uma linha. Exceção com frames ele não melhora.

## 2. Parsing e normalização de stack traces

| opção | manutenção | licença | desempenho | esforço | compatibilidade | observação |
|---|---|---|---|---|---|---|
| stacktrace-parser 0.1.11 (02/2025) | Ativa | MIT | Regex por linha | Baixo, mas só JavaScript | CJS | Navegadores e Node. |
| errorstacks 2.4.2 (05/2026) | Ativa | MIT | Regex por linha | Baixo, só JavaScript | CJS, sem dependências | Firefox, Chrome, Edge e Node. |
| error-stack-parser-es 2.0.1 (07/2026) | Ativa | MIT | Regex por linha | Baixo, só JavaScript | ESM, sem dependências | Continuação do error-stack-parser, que está parado desde 2023. |
| java-stack-parser 1.0.0 (10/2016) | Abandonada | Apache-2.0 | Regex por linha | Médio | CJS | Só Java. O java-stacktrace é LGPL: evitar. |
| sharp-stacktrace 0.0.7 (04/2015) | Abandonada; o repositório some (404). | ISC | Não verificado | Médio | CJS | Só .NET em inglês. |
| @okuryu/grok-js 5.0.0 (11/2026) | Ativa (fork recente) | ISC | Regex compilada por padrão | Médio | CJS, JS puro | Feito para texto cru, mas os documentos já chegam estruturados (ECS). node-grok e grok-js dependem de addon nativo: evitar. |
| Interno: `signature.ts` | Interno | - | Uma passada | - | - | .NET (inglês e português), Java/Kotlin, Node e Python. |

Os parsers de JavaScript têm milhões de downloads por semana porque são dependência indireta de ferramentas como Jest, Vite e Sentry. Esse número não indica uso em análise de logs.

**Recomendação: manter o interno.**
- Nenhum pacote cobre .NET (inglês e português), Java e Python juntos.
- Trocar só a parte de Node ganharia pouco e acrescentaria uma dependência.

## 3. Detecção de anomalias e picos

| opção | manutenção | licença | desempenho | esforço | compatibilidade | observação |
|---|---|---|---|---|---|---|
| simple-statistics 8.0.0 (10/2026) | Ativa | ISC | O(n) ou O(n log n): mediana, MAD, quantis, z-score, regressão | Baixo | ESM + CJS, sem dependências | Blocos de construção, não um detector pronto. |
| @stdlib/stats-incr-mgrubbs 0.2.3 (02/2026) | Ativa | Apache-2.0 | Incremental, O(1) por ponto numa janela móvel | Baixo a médio | CJS, 21 pacotes @stdlib pequenos | O teste de Grubbs supõe distribuição normal, e contagens esparsas pedem transformação. Evitar o pacote agregado @stdlib/stats (41 MB). |
| s-h-esd 0.0.3 (09/2019) | Abandonada | MIT no npm, sem arquivo de licença no GitHub | STL + ESD generalizado, com sazonalidade diária e semanal | Médio | CJS | Depende de uma recriação em JavaScript da biblioteca matemática do R (GPL): risco de licença. |
| arima 0.2.8 (02/2026) | Lenta | MIT no npm, sem licença detectada no GitHub | Ajuste numérico por série. Milhares de séries (erro x ambiente) pesam. | Alto | CJS + WASM. Precisa de `destroy()`. | Previsão + resíduo: exagero para contagem por hora. |
| isolation-forest 0.0.9 (08/2021) | Abandonada | MIT | Treino O(t · ψ log ψ) | Médio | CJS | Multivariado, não é para série temporal. |
| Interno: `detectors.ts` | Interno | - | Mediana de 3 blocos x `fatorPico` | - | - | Seis detectores: nova, regressão, pico, espalhamento, canário e divergência. |

**Recomendação:**
- Volume não é o problema. As séries são contagens por hora, com poucos milhares de pontos por erro e ambiente.
- O que pode melhorar é o método: estatística robusta (mediana e MAD) e sazonalidade por hora da semana.
- simple-statistics é a única adição que vale considerar. Mesmo assim, escrever MAD ou EWMA no próprio `detectors.ts` custa o mesmo.

## 4. Classificação de severidade

**Como os logs chegam:** a coleta só traz os níveis cadastrados como erro (ERROR, FATAL...). Log sem nível vira ERROR.

**O que é severidade aqui:** a gravidade de cada tipo de erro dentro dessa faixa. A prioridade por impacto já existia nos detectores (`PESO` e `score`).

**Por que não ML:** um classificador de aprendizado de máquina precisaria de uma base rotulada, que o app não tem.

| opção | manutenção | licença | desempenho | esforço | compatibilidade | observação |
|---|---|---|---|---|---|---|
| json-rules-engine 7.3.1 (02/2025) | Ativa, ritmo lento | ISC | O(regras) por erro, assíncrono | Baixo a médio | CJS, 4 dependências JS | Regras em JSON (tipo, ambiente, contagem para severidade), que poderiam ficar nos ajustes. |
| wink-naive-bayes-text-classifier 2.2.1 (12/2022) | Lenta | MIT | Naive Bayes, O(tokens) | Alto | CJS | Precisa de rótulos. O modelo é em inglês, e as mensagens são em português. |
| natural 8.2.6 (10/2026) | Ativa | MIT | Bayes e regressão logística | Alto | CJS, 14 dependências, 13,5 MB | Traz clientes de pg, mongoose e redis em tempo de execução. Pesa no pacote do Electron. |
| @huggingface/transformers 4.3.2 (10/2026) | Ativa | Apache-2.0 | Inferência de modelo por mensagem. Não medido. | Alto | ESM, mas traz binários nativos (~300 MB) e exige `asarUnpack` | Exagero para o caso. |
| Interno: `severity.ts` | Interno | - | Algumas regex por tipo de erro, calculadas uma vez e guardadas na assinatura | - | - | Implementado nesta entrega (detalhes abaixo). |

**Outros vistos, sem recomendação:**
- brain.js: em beta desde 2024.
- limdu: LGPL.
- bayes: sem licença declarada no npm nem no GitHub.

**Recomendação seguida: regras, não ML.**

`classifySeverity` dá a cada assinatura uma de quatro severidades:

| severidade | quando |
|---|---|
| Crítica | Nível FATAL, CRITICAL e parecidos; falta de memória, estouro de pilha, violação de acesso à memória; disco cheio, corrupção ou perda de dados. |
| Alta | Banco de dados, conexão, rede, timeout e mensageria; HTTP 502, 503 e 504 e serviço indisponível; NullReference e erros de tipo, índice ou conversão. |
| Baixa | Validação, argumento, formato, "não encontrado", requisição inválida, autenticação e autorização (401/403), cancelamento, regra de negócio e conflito; também os níveis WARN e INFO. |
| Média | Todo o resto. |

A ordem conta: crítica vence alta, que vence baixa.

Como é gravada:
- Fica em `assinaturas.severidade`, que só sobe.
- Tem índice próprio, por isso o filtro por severidade do painel sai direto do banco.

Se um dia o usuário precisar editar as regras com operadores prontos, o json-rules-engine é o candidato.

### Categoria (entrega seguinte)

A pré-categorização (banco de dados, rede, tempo esgotado, acesso, nulo, dados, arquivo, recursos, configuração, concorrência, código, negócio, alerta)
seguiu a mesma recomendação: regras, sem biblioteca. `classifyCategory` (`src/shared/category.ts`) olha o tipo da exceção raiz, depois a mensagem,
depois tipos genéricos demais para decidir sozinhos (`InvalidOperation`, `IllegalState`) e por fim os métodos do stack.

Conferida com uma cópia de um `logs.db` real (3.023 assinaturas, cerca de 3,4 milhões de ocorrências): "outros" ficou com 347 assinaturas e menos de 1% das ocorrências.
A categoria fica em `assinaturas.categoria` (migração v2, com índice). Quando as regras mudam, `CATEGORY_RULES_VERSION` sobe e o banco reclassifica tudo ao abrir.

## Candidatas para depois

| quando | o quê |
|---|---|
| O detector de pico passar a usar MAD e sazonalidade | simple-statistics (ISC, sem dependências). Também dá para fazer igual no `detectors.ts`. |
| Medições mostrarem que mensagens sem stack fragmentam grupos | @agentix-e/drain-ts ou talisman, só como "parecidos com este" na tela, nunca como chave gravada. O drain-ts é novo e tem um único mantenedor: há risco de abandono. |

Pela regra do projeto, um algoritmo como Drain ou MinHash tem dois caminhos:
- entra como dependência, mantendo o aviso de licença;
- ou é reescrito a partir do artigo original, sem copiar código de terceiros.

## Fontes

O npm de cada pacote fica em `https://www.npmjs.com/package/<nome>`. Os metadados vieram de `https://registry.npmjs.org/<nome>`.

- **Agrupamento:**
  - https://github.com/AgentiX-E/drain-ts
  - https://github.com/Yomguithereal/talisman
  - https://github.com/ka-weihe/fastest-levenshtein
  - https://github.com/xwxfox/lsh.ts
  - https://github.com/arkin0x/simhash-ts
  - https://github.com/duhaime/minhash
  - https://github.com/aceakash/string-similarity
  - https://github.com/counterrealist/simhash
  - https://github.com/ananotherdeveloper/drain3js
- **Stack traces:**
  - https://github.com/errwischt/stacktrace-parser
  - https://github.com/marvinhagemeister/errorstacks
  - https://github.com/made-in-common/error-stack-parser-es
  - https://github.com/tbouron/java-stack-parser
  - https://github.com/IAFEnvoy/java-stacktrace
  - https://github.com/okuryu/grok-js
- **Anomalias:**
  - https://github.com/simple-statistics/simple-statistics
  - https://github.com/stdlib-js/stats-incr-mgrubbs
  - https://github.com/elwlwlwk/s-h-esd
  - https://github.com/R-js/libRmath.js
  - https://github.com/zemlyansky/arima
  - https://github.com/rafat/ctsa
  - https://github.com/jayhaluska/isolation-forest-js
- **Severidade:**
  - https://github.com/CacheControl/json-rules-engine
  - https://github.com/winkjs/wink-naive-bayes-text-classifier
  - https://github.com/NaturalNode/natural
  - https://github.com/huggingface/transformers.js
  - https://github.com/BrainJS/brain.js
  - https://github.com/erelsgl/limdu
  - https://github.com/ttezel/bayes
