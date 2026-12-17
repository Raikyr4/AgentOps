# AgentOps

App desktop local para um time de devs trabalhar com agentes de IA versionados no Git.
Cada dev roda o AgentOps na própria máquina, usando as próprias contas do Claude Code e do Codex.
Os agentes, as skills e os workflows ficam num repositório compartilhado: um `git pull` e todo mundo está com a mesma versão.

## Escopo

Dentro:
- Projetos ligados a pastas do computador, com chats separados por projeto (como o Claude).
- Aba de Agentes: criar e editar agentes (instruções, skills, motor e modelo), cada um numa pasta escolhida ao criar.
- Aba de Workflows: sequências simples de agentes.
- Botão "Carregar": atualiza agentes, skills e workflows de uma pasta com Git (`git pull`).
- Aba de Agenda: um agente ou workflow roda sozinho num projeto em horários escolhidos (só com o app aberto).
- Aba de Logs: coleta erros do Kibana ou do Elasticsearch, agrupa por assinatura e aponta achados.
- Aba de Ambientes: clientes, versões e servidores vistos nos logs de erro.
- Aba de Qualidade (em desenvolvimento): projetos do SonarQube ligados a pastas, com quality gate, apontamentos, hotspots e o risco combinado com os logs.
- Conta do GitHub: login do `gh`/`git` da máquina ou token pessoal, para clonar e escolher repositórios.

Fora (não implementar):
- Gatilhos por evento (webhook, push, e-mail). A agenda é só por horário.
- Conectores de e-mail, Slack e afins.
- Servidor próprio ou sincronização em nuvem. Tudo é local; o compartilhamento é pelo Git.

## Stack

- Electron + TypeScript.
- Front: React + Tailwind + shadcn/ui + ícones Lucide.
- Dados locais: SQLite.

## Backend de agentes

- Os agentes rodam pelos CLIs oficiais já instalados e logados na máquina: `claude` (Claude Code) e `codex`.
- A camada de execução cuida de: iniciar o CLI, ler a saída em streaming, manter sessão por conversa, suporte a várias contas.
- A camada de execução fica em `src/engine`. Ao mexer nela, manter a mesma interface (`runTurn`, `EngineEvent`) e os testes passando.
- Código de terceiros só entra se a licença permitir uso comercial, mantendo os avisos de licença exigidos.
- NUNCA extrair ou reutilizar o token OAuth da assinatura do Claude para chamar a API diretamente. A assinatura só pode ser usada através do Claude Code oficial.
- Contas múltiplas: cada conta é um diretório de configuração separado do CLI (ex.: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`).
  O caso de uso base é 2 contas do Claude + 1 do Codex por dev. O AgentOps cadastra a conta, chama o login
  oficial (`claude auth login`, `codex login`) e checa o status, sem nunca ler os tokens (`src/engine/login.ts`).
  Na interface: uma tela de Contas com adicionar, renomear (só o nome; a pasta de login fica), logar, status e conta padrão de cada motor.

## Interface

- Visual moderno e limpo, estilo ferramenta de dev.
- Layout em duas colunas:
  - Esquerda: trilho de abas na ordem Agentes, Skills, Workflows, Agenda, Projetos, Logs, Ambientes e Qualidade (o foco é criar agentes e workflows; as conversas por projeto vêm depois, e o app abre em Agentes), lista do item selecionado abaixo, botão "Carregar" fixo no rodapé com indicador de atualização disponível.
  - Direita: conteúdo. Projetos → chat com seletor de agente ou workflow. Agentes → formulário. Workflows → lista de passos reordenável.
  - Topo do conteúdo (`ViewHeader`): voltar, avançar e recarregar (`src/renderer/src/lib/nav.tsx`, histórico no `App.tsx`). Alt+Seta e os botões laterais do
    mouse andam no histórico (tela, filtros e período dos logs); F5 relê os dados e monta de novo só as telas de dados (o Ctrl+R do Electron recarrega a janela).
- Tema escuro por padrão, cores definidas como tokens (canvas, sidebar, surface, text, textMuted, border, accent, success, warning, danger).

## Pastas de agentes (versionadas em cada pasta)

O repositório do AgentOps contém só o código da ferramenta. Agentes, skills e workflows NUNCA são commitados aqui.
Não existe um repositório único escolhido no começo: cada agente, skill e workflow mora numa **pasta**, escolhida
no formulário ao criar (a de um projeto, a de um repositório da equipe ou qualquer outra). Depois de criado, a pasta
fica fixa; para mudar, crie de novo na outra. Código em `src/core/library.ts` (leitura e junção das pastas).

- Numa pasta comum (um projeto) os arquivos ficam em `<pasta>/.agentops/agents|skills|workflows`. Se a pasta é um
  repositório Git, o `.agentops/` vai junto no repositório do projeto e qualquer um que clonar recebe os agentes.
- Repositório da equipe no formato antigo (`agents/`, `skills/` ou `workflows/` na raiz, sem `.agentops/`) continua
  sendo lido e gravado na raiz (`folderRoot`).
- A lista de pastas fica nos dados locais (`pastasAgentes`: caminho + URL de onde foi clonada). Entram nela:
  a pasta escolhida ao criar um item, uma pasta adicionada à mão ("Adicionar pasta"), um repositório clonado ou criado
  pelo AgentOps (`cloneRepo`, `createRepo`, `useRepo`) e, sozinhos, os projetos que já têm `.agentops/` (ao abrir o app e ao
  adicionar o projeto). "Tirar da lista" não apaga arquivos.
- O antigo `configRepo` (um repositório só) vira a primeira pasta da lista na primeira vez que o app abre
  (`migrateConfigRepo`), e as conversas de agente dele passam a apontar para a pasta.
- Mesmo nome em pastas diferentes é permitido. A resolução é sempre "da mesma pasta primeiro" (`scopedConfig`):
  o agente de um alvo com `pasta` vem dessa pasta; sem `pasta`, vem da pasta do projeto da conversa; as skills de um
  agente e os agentes dos passos de um workflow vêm primeiro da pasta dele, depois das outras.
- Na barra lateral, agentes, skills e workflows ficam agrupados por pasta (como as sessões), com Carregar, Enviar,
  Abrir pasta e Tirar da lista no menu do grupo.
- Quem ainda não tem repositório da equipe pode criar um do zero em "Adicionar pasta": `git init`,
  pastas `agents/`, `skills/` e `workflows/` e um README (`initRepo`, modelo em `src/shared/template.ts`),
  com a URL de um repositório vazio como remoto opcional. O primeiro envio cria o branch no remoto.
- Skill nova no formulário já começa com um esqueleto (Quando usar / Procedimento / Regras / Resultado esperado).

Estrutura de uma pasta (em `.agentops/` num projeto; na raiz num repositório da equipe no formato antigo):

```
<pasta>/.agentops/
  agents/       backend.md, frontend.md, qa.md
  skills/       <nome>/SKILL.md (ou <área>/<nome>/SKILL.md)
  plugins/<plugin>/skills/   opcional: skills no layout de plugin do Claude Code, lidas também
  workflows/    corrigir-tarefa.yaml, novo-projeto.yaml
```

Agente (frontmatter + instruções em markdown):

```markdown
---
nome: backend
motor: claude        # claude | codex
modelo: opus
skills: [backend, testes]
logs: erros          # opcional: erros | prevencao (contexto dos logs do Kibana)
sonar: sim           # opcional: apontamentos do SonarQube do projeto ligado à pasta
permissao: comandos  # opcional: leitura | editar | comandos | total
---
Instruções do agente...
```

Permissão: é de quem usa a máquina, não do agente. Um único nível por máquina (tela de Contas, dados locais, padrão `editar`) vale para todos os agentes e workflows. O frontmatter do agente não tem esse campo; `permissao:` em arquivo antigo é ignorado.
- `leitura`: claude `--permission-mode plan`, codex `--sandbox read-only`.
- `editar`: claude `acceptEdits`, codex `workspace-write`.
- `comandos`: claude `acceptEdits` + `--allowedTools Bash PowerShell` (no Windows os comandos vão pela PowerShell), codex `workspace-write`.
- `total`: claude `--dangerously-skip-permissions`, codex `--dangerously-bypass-approvals-and-sandbox`.

Workflow:

```yaml
nome: corrigir-tarefa
descricao: Corrige a tarefa e testa   # opcional, aparece no chat
passos:
  - agente: backend
    respostas:                        # opcional: campos que o agente devolve num bloco JSON no fim
      corrigido: sim/nao              # tipos: sim/nao | numero | [opções] | texto
      arquivos: numero
      status: [aprovado, reprovado]
  - agente: qa
    se:                               # opcional: falsa → passo pulado
      todas:                          # ou "alguma"
        - corrigido: sim
        - arquivos: "> 0"
    modelo: sonnet                    # override opcional (também: esforco)
    instrucao: |                      # opcional: texto normal, sem variáveis
      Teste a correção e descreva o que validou.
    recebe: [pedido, anterior]        # opcional; este é o padrão
```

Workflow, campos do passo:
- `agente` (obrigatório), `modelo`, `esforco`.
- `instrucao`: o que o agente faz no passo. O que ele recebe vai abaixo, cada parte com título.
- `recebe`: lista de `pedido` (mensagem do chat), `anterior` (saída do passo anterior) e
  `respostas` (respostas dos passos anteriores). Sem a chave: `[pedido, anterior]`.
- `respostas`: mapa `campo: tipo`. Tipos: `sim/nao`, `numero`, lista de opções (o agente escolhe
  uma; fora da lista, conta como sem resposta) e `texto` (não entra em condição).
  Nome do campo: minúsculas, números e `_`; `pedido`, `anterior` e `respostas` são reservados.
- `se`: `todas:` ou `alguma:` com regras `- campo: valor`. Valor sem operador = igual;
  com operador: `"!= x"`, `"> n"`, `">= n"`, `"< n"`, `"<= n"`. Mapa direto (`se: { corrigido: sim }`) = todas.
- Sem variáveis nem expressões digitadas: na interface, campos, operadores e valores saem de listas.
- O "Carregar" e o runner acusam regra com campo que nenhum passo anterior responde ou que não
  combina com o tipo dele (número com `>`, opção que não está na lista).
- Formato antigo ainda é lido: `tarefa` com `{{pedido}}`/`{{anterior}}` vira `instrucao` + `recebe`;
  `se` em texto (`a e b`, `x > 0`) vira regras. Expressão que mistura `e` com `ou` fica como texto
  até alguém refazer no editor. Salvar pelo editor grava no formato novo.

Regras:
- Nada de contas, tokens ou dados pessoais nas pastas de agentes.
- "Carregar" = `git pull --ff-only` na pasta + recarregar a lista + mostrar o que mudou. "Enviar" = commit só dos
  arquivos de agentes, skills e workflows da pasta + `git push`.
- Numa pasta de projeto (`.agentops/` dentro de um repositório de código), Enviar nunca leva o código: as alterações,
  os commits "não enviados" e os "novos no remoto" contam só o que está em `.agentops/`; Enviar recusa se o branch não
  existir no remoto ou se houver commits de código ainda não enviados (esses vão pelo fluxo normal do projeto).
  Carregar é o `git pull --ff-only` do branch (traz também o código do remoto) e recusa se houver arquivo rastreado
  alterado fora de `.agentops/`.
- O rodapé da conversa (Carregar/Enviar) aparece só quando a pasta do projeto está na lista de pastas e é um repositório Git.

## Login

- O AgentOps entra com o usuário da máquina, sem conta própria e sem exigir repositório (`src/main/session.ts`, regras puras em `src/core/machine-login.ts`).
- Windows: usuário sugerido `USERDOMAIN\USERNAME` (aceita `usuario@empresa`). A senha é conferida com `LogonUserW` (logon de rede) numa PowerShell à parte;
  vai só pelo stdin, nunca na linha de comando, em log ou em disco.
- macOS e Linux: entra só o usuário do sistema, sem senha.
- "Lembrar neste computador" guarda só o login em `sessao:lembrado`, válido enquanto o usuário do sistema for o mesmo. "Sair" (em Contas) apaga.

## Dados locais (não versionados)

- Lista de pastas de agentes (`pastasAgentes`): caminho e, se foi clonada pelo AgentOps, a URL.
- Mapeamento motor → conta, por máquina (ex.: `claude → conta-1`).
- Uso das contas: a última leitura boa de cada conta em `usoLido` nos ajustes (só porcentagens e datas). Durante um turno, o `rate_limit_event`
  do Claude Code atualiza essa leitura (`src/engine/usage-gate.ts`); a consulta `get_usage` vale 4 minutos e, falhando, espera de 5 min a 1 h.
- Projetos: nome + caminho da pasta.
- Chats: mensagens no SQLite + ID da sessão do CLI, para continuar a conversa depois.
- Perguntas pendentes ficam em `pausas`, uma por chat. A pausa guarda a sessão, o motor, a conta e, em workflows, a definição e o contexto da execução.
- Agenda: tabelas `agendamentos` e `agendamento_execucoes` no banco do app (últimas 50 execuções por agendamento).
- Segredos (token do GitHub, senha do Kibana, token do SonarQube): cifrados com o `safeStorage` do Electron em `segredo:<nome>` nos ajustes.
  Nunca voltam para a interface, nunca vão para log nem para o ambiente dos agentes.
- Logs: configuração em `logs` nos ajustes; dados em `logs.db` (pasta do app), separado do banco principal, com retenção configurável (padrão 45 dias).
  Guarda só contagem por hora e até N amostras por erro e dia, já mascaradas (CPF, CNPJ, PIS, e-mail, usuário, senhas e tokens).
- Ícones escolhidos (por erro, por tipo de erro, por categoria e por cliente, imagem já reduzida a 96 px): `icones` nos ajustes (`src/main/icons.ts`).
  Ordem do ícone de um erro: o do erro, o do tipo, o escolhido para a categoria, o padrão da categoria e, por fim, o da severidade. A cor vem sempre da severidade.
- SonarQube: configuração em `sonar` nos ajustes (URL, organização, projetos ligados a pastas, intervalo); cópia da última análise em `sonar.db` (pasta do app).

## Regras de execução

- Prioridade de modelo:
  1. Rodando workflow: override do passo, senão o modelo do agente.
  2. Agente chamado direto no chat: modelo selecionado no chat; o agente entra só com instruções e skills.
- Workflow é sequencial: cada passo recebe o pedido original + a saída do passo anterior (ou a própria `tarefa`).
  Um passo com `se` falso é pulado; fora isso, sem desvios nem laços: a fila é sempre a mesma.
- Dá para refazer o último pedido a partir de um passo: os passos anteriores valem como estão.
- Os agentes rodam na pasta do projeto do chat. Na aba Agentes (conversa sem projeto), rodam na pasta do agente
  (conversas de antes das pastas continuam na pasta própria em `agent-chats/<id>`).
- Agentes e passos podem encerrar o turno com um bloco `pergunta` contendo JSON com `pergunta` e `opcoes` opcionais. O app mostra o cartão e deixa a fila aguardando. A resposta retoma a sessão e a conta da pausa. Se a sessão se perdeu, recomeça o passo com o pedido, a pergunta e a resposta. As `respostas` estruturadas só entram nas variáveis quando o passo termina.
- O modo **Planejar** em **Quem responde** usa Claude ou Codex em leitura na pasta do projeto, com o catálogo e os caminhos das pastas de agentes. Um bloco `proposta` pode indicar um workflow ou propor um novo usando os agentes do catálogo. O clique em **Usar este** ou **Criar e usar** revalida a proposta, grava o YAML novo (em `.agentops/` da pasta do projeto) sem commit quando necessário e roda o workflow com o resumo editado.

## Agenda

- Regra por horários fixos (`09:00`, `14:00`) ou intervalo (5 min a 12 h, com faixa do dia opcional), nos dias escolhidos.
  As regras puras ficam em `src/shared/schedule-rule.ts`; o relógio (`Scheduler`, `src/core/schedule.ts`) confere a cada 20 s.
- Cada disparo abre uma conversa nova no projeto ("nome · dd/mm HH:MM") e manda o pedido pelo runner.
- Horário perdido com o app fechado roda uma vez ao abrir (`recuperar`), nunca a fila toda. Se a execução anterior ainda roda, a nova é pulada.
- Comando que pede aprovação numa execução agendada espera os mesmos 2 minutos e é negado sem ninguém para aprovar.

## Logs de produção (Kibana)

- Código em `src/core/logs/` (genérico, sem nada de um cliente específico). URL, índices e nomes de campo são cadastrados
  na tela; os padrões seguem o ECS (`@timestamp`, `message`, `log.level`, `service.environment`...). Índice com `{AAAA.MM}` vira um por mês da janela.
- Kibana: `POST /internal/search/es` com `kbn-xsrf`. Elasticsearch: `/<índice>/_search`. Só leitura. Usuário e senha = Basic; só senha = ApiKey.
- Coleta incremental por fonte, janelas de 1 h, cada uma numa transação com o cursor; relê 30 min para pegar atrasados (ids já vistos não contam de novo).
  As páginas (4 mil documentos) saem da contagem por fatia; fatia maior que a página é recontada por segundo e depois por milissegundo (`fetchErrors`).
  Milissegundo com mais de uma página: páginas por posição (`from`/`size`) até o limite do Elasticsearch (`JANELA_ES`, 10 mil); o resto fica de fora
  com um aviso na coleta, sem travar o cursor.
  Roda numa worker thread (`src/main/logs-worker.ts`, com a própria conexão ao `logs.db` em WAL): a janela não trava. Se a thread não subir,
  coleta no processo principal, devolvendo a vez entre janelas. Automática no intervalo cadastrado, só com o app aberto.
- Filtro da coleta (`filtro` na configuração): ambientes fora (ou só alguns) e uma consulta na sintaxe da barra do Kibana (KQL simples ou Lucene,
  convertida por `toLucene`). Vai na própria consulta ao Elasticsearch (`must_not`/`query_string`), então o que não passa nem é baixado.
  Termo sem campo procura no campo da mensagem. "Medir com o filtro" conta os erros de 24 h com e sem o filtro.
- Assinatura = exceção raiz + até 5 frames de código próprio (stack de .NET em inglês e português, Java/Kotlin, Node e Python).
  Sem stack: mensagem sem valores variáveis. Prefixos de terceiros (`framesExternos`) ficam fora da chave.
- Detectores: `nova`, `regressao`, `pico`, `espalhamento`, `canario` (só homologação) e `divergencia` (servidores do mesmo ambiente em versões diferentes).
  Novidade, pico, regressão e canário esperam 48 h de histórico. Achado novo de `nova`, `regressao` ou `canario` gera notificação.
- Ruído: regras por tipo, regex da mensagem, regex de frame ou assinatura ("Silenciar" na tela de um erro).
- Ambientes, versões e servidores saem dos próprios logs de erro: quem não registrou erro na janela não aparece.
- Esquema do `logs.db` versionado por `PRAGMA user_version`, com migrações de ida e volta em `MIGRACOES` (`store.ts`), cada uma numa transação.
  A v1 cria `contagens_dia` (rollup por dia de São Paulo, montado aos poucos do dia mais novo para o mais antigo; `meta.rollup_desde` diz até onde
  já cobre), `assinaturas.severidade`, índices de cobertura e as tabelas `meta` e `limpezas`. Volta para a v0 sem perder as contagens por hora.
  A v2 cria `assinaturas.categoria` (com índice) e classifica as assinaturas que já existem; a volta tira só a coluna.
  A v3 cria `limpezas.tipo` (`retencao`, `periodo` ou `tudo`), `limpezas.ate` (fim do período) e o índice `amostras(ts)`; a volta tira as
  colunas e o índice e apaga do histórico as exclusões de período (a v2 só entende "anterior a").
- Severidade derivada por regras (`classifySeverity` em `src/shared/severity.ts`): nível do log, tipo da exceção e mensagem; crítica, alta, média ou baixa.
  Fica gravada na assinatura e só sobe. Sem ícone escolhido, o erro usa o ícone padrão da severidade.
- Categoria derivada por regras (`classifyCategory` em `src/shared/category.ts`): tipo da exceção raiz, depois a mensagem, depois tipos genéricos
  (`InvalidOperation`, `IllegalState`) e por fim os métodos do stack. 14 categorias, cada uma com ícone padrão; `outros` usa o da severidade.
  Ao mudar as regras, suba `CATEGORY_RULES_VERSION`: o `logs.db` guarda a versão em `meta.categoria_regras` e reclassifica tudo ao abrir.
- Clientes de um erro: por ambiente + tenant (o mesmo número em outro ambiente é outro cliente), com o nome do cadastro ou o que os logs trazem
  (`tenantNames` em `clients.ts`, também pelos outros nomes do mesmo ambiente no cadastro). Os cards da tela do erro contam pelo `alcance`
  (`store.reach`, distintos sem "N/A"); as listas vêm cortadas nos maiores (100 ambientes e versões, 200 servidores, 500 clientes).
- Painel (`panel.ts`): período em dias inteiros no fuso America/Sao_Paulo (`src/shared/period.ts`), semana de segunda a domingo; abre na semana atual.
  Atalhos hoje, semana, 7 dias, 30 dias e mês atual, ou intervalo. O período anterior tem a mesma duração (semana passada, mês passado até o mesmo dia).
  Dias inteiros saem do rollup e o resto da tabela por hora. Agregações e lista paginada (`signaturePage`, 25/50/100, por frequência ou impacto) saem prontas
  do processo principal; nada é filtrado no renderer. Clicar na severidade, numa categoria, num ambiente, numa célula do mapa de calor ou em "erros novos" vira filtro.
  As setas do período andam uma semana, um mês ou a mesma quantidade de dias (`shiftPeriod`) e não passam de hoje.
- Retenção (`retencao` na configuração): 7 a 365 dias, limpeza automática opcional a cada 6 h a 7 dias, só com o app aberto. A limpeza apaga em lotes de 5 mil linhas,
  cedendo a vez entre lotes, e registra em `limpezas` quando rodou e quantas linhas saíram. Reduzir a retenção pede confirmação com o que vai sumir.
- Apagar à mão (`logsDelete`, mesma fila da limpeza; outra limpeza em curso recusa o pedido, e a coleta gravando faz esperar): os dias de um período
  (dias inteiros de São Paulo, validados por `cleanDeleteTarget`: período inválido é recusado, nunca vira um padrão) ou tudo. Confirmação com a prévia
  (`logsDeletePreview`); tudo pede a palavra APAGAR. O cursor da coleta não volta (o que saiu não é baixado de novo), e o começo do histórico das
  fontes que cruzam o trecho passa para depois dele (os detectores esperam em vez de ver tudo como novo). Período: em lotes; os `docs_vistos` ficam
  (a releitura de 30 min continua valendo); os tipos de erro que ficam perdem o total que saiu e recalculam a última vez caída no trecho (a primeira vez fica, como na retenção).
  Tudo: cada tabela esvaziada de uma vez (inclusive `docs_vistos`), `inicio = ate` nos cursores, `rollup_desde` completo e `VACUUM`.
  A próxima limpeza automática conta só as da retenção (`lastRetentionStart`).
- Na tela de fontes, o nome é só um apelido (o id fica ao renomear) e não filtra nada: quem escolhe os logs é o índice; filtrar por campo do log
  (`fonte: vendas`) é na consulta do filtro da coleta.

### Agentes que caçam e previnem bugs

- Frontmatter opcional `logs:` no agente: `logs: erros`, `logs: prevencao` ou `logs: { modo: erros, horas: 48, max: 5 }` (horas até 720, max até 25).
  `ambientes: [SUL, OES]` limita erros, amostras e pontos quentes a esses ambientes (sigla ou nome visto nos logs). Sem erro neles,
  o agente recebe o aviso e nunca os erros dos outros ambientes. Sem a chave: todos.
- O runner chama `agentContext` e junta o contexto às instruções no começo de cada conversa e de cada workflow (o contexto é lido no início do workflow).
  `erros`: os erros priorizados (achados abertos, depois os mais frequentes) com stack, ambientes, versões, `git log anterior..atual` nas regressões e amostras mascaradas.
  `prevencao`: os pontos quentes (arquivos e classes próprios que mais aparecem nos erros) e a orientação de revisar os fluxos ao redor.
  Falha ao ler os logs não derruba o turno; sem Kibana cadastrado, o agente recebe só o aviso.
- "Mandar para agente" (tela de um erro) abre uma conversa no projeto com o erro e o pedido escolhido, e marca o achado como "Em análise".
- "Montar o time" pede a pasta e cria nela, só se faltarem, `cacador-de-bugs`, `revisor-preventivo` e o workflow `caca-bugs`, sem commit
  (modelos em `src/core/logs/team.ts`).

## SonarQube

> **Em desenvolvimento.** A integração ainda não foi testada com um servidor SonarQube real: foi validada só com um servidor simulado
> nos testes (`test/sonar.test.ts`) e com dados fictícios na interface. Pode ter falhas com versões, permissões ou volumes diferentes
> e deve ser melhorada conforme o uso. Ao mexer aqui, confira contra um servidor de verdade antes de dar como pronto.

- Código em `src/core/sonar/` (cliente, cache e relatório) e `src/main/sonar.ts` (configuração, cofre, sincronização e contexto dos agentes).
- Só leitura pela Web API, com token de usuário (Basic `token:`), guardado no cofre como `segredo:sonar`. Funciona com SonarQube Server e SonarCloud (organização opcional).
  Endpoints: `system/status`, `users/current`, `components/search`, `components/show`, `qualitygates/project_status`, `measures/component`,
  `issues/search` (só abertos), `hotspots/search` e `measures/component_tree`. Servidor 10.2+: `impacts` viram tipo e severidade.
- Cada projeto do Sonar é ligado a uma pasta do computador (a do repositório). "Buscar projetos" sugere a pasta pelo `sonar-project.properties`.
- Sincronização a cada N horas (padrão 6), só com o app aberto, até 3 pedidos ao mesmo tempo. Projeto com a mesma data de análise não é baixado de novo.
  Guarda até 1.500 apontamentos por projeto (bugs e vulnerabilidades primeiro, depois code smells de severidade alta), os hotspots e os arquivos com mais linhas sem teste.
  Um projeto que falha não derruba os outros.
- Risco combinado: cruza os arquivos que aparecem no stack dos erros do Kibana (pontos quentes) com os do Sonar, pelo fim do caminho ou pelo nome da classe.
  A nota soma erros, tipos de erro e ambientes dos logs com bugs, vulnerabilidades, hotspots, code smells e falta de cobertura do arquivo.
- Frontmatter opcional `sonar:` no agente: `sonar: sim` ou `sonar: { projeto: "acme:vendas-api", tipos: [BUG, VULNERABILITY], severidade: MAJOR, max: 15 }`
  (max até 50). Sem `projeto`, usa o projeto ligado à pasta onde a conversa roda (a ligação mais funda vence).
  O agente recebe o quality gate, as notas, as regras que mais aparecem, o risco combinado, os apontamentos filtrados e os hotspots.
  O runner passa a pasta da conversa para o `agentContext`; falha ao ler o Sonar não derruba o turno.
- "Mandar para agente" (tela de um projeto) abre uma conversa no projeto escolhido com o arquivo (ou o resumo do projeto) e o pedido.

## GitHub

- Modo `maquina`: usa o `gh` já logado (lista contas, conta ativa, repositórios) e o autor do `git config`. O AgentOps nunca lê o token do `gh`.
- Modo `token`: o token é validado no GitHub antes de salvar e fica no cofre. O `git` do AgentOps o recebe por `GIT_CONFIG_*`
  (cabeçalho de autorização só para `https://github.com/`), nunca na linha de comando. Os agentes não recebem o token.

## Aprovação de comandos

- Em **Contas → Aprovação de comandos**, os prefixos locais começam com `git push`, `gh pr create` e `az repos pr create`. No nível **Comandos**, o CLI interrompe o comando que corresponde a uma regra e o chat mostra o comando inteiro e a pasta de trabalho.
- **Aprovar** libera uma tentativa. **Negar**, cancelar, fechar a janela ou deixar passar dois minutos envia uma negativa. Os níveis **Só leitura** e **Editar arquivos** bloqueiam comandos que correspondem à lista. No nível **Total**, o AgentOps executa sem suas regras de aprovação.
- O Claude recebe regras `ask` ou `deny` para Bash e PowerShell, e conversa com o host em streaming no nível **Comandos**. O Codex usa `app-server` com a categoria de aprovação de regras habilitada. O AgentOps cria um arquivo `agentops-*.rules` na pasta `rules` da conta durante o carregamento da sessão e o remove em seguida.
- Uma aprovação do Codex pode liberar o comando fora do sandbox. O cartão aceita comandos simples. Envie uma publicação por vez e use `--body-file` para textos de PR com várias linhas. Regras de prefixo cobrem invocações que o CLI reconhece. A garantia contra publicações indiretas depende de permissões no servidor Git e de credenciais de publicação controladas por uma pessoa.
- Para testar com CLIs autenticados, rode `node scripts/try-approvals.ts claude` e `node scripts/try-approvals.ts codex`. O teste usa `git push -h` em uma pasta temporária e nega todos os pedidos.

## Ordem de construção

1. Motor do chat sem interface: rodar `claude` e `codex` numa pasta, ler o streaming, retomar sessão, alternar conta.
2. Pastas de agentes + leitura de agentes, skills e workflows + botão "Carregar".
3. Interface: layout de duas colunas, projetos e chats.
4. Aba de Agentes (formulário que grava o arquivo).
5. Aba de Workflows e execução sequencial.
