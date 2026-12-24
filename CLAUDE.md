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
- Aba de Navegador: navegador embutido com os logins feitos nele (Zendesk, Jira...), usado pelos agentes com `navegador:` e aberto também ao lado de qualquer conversa.
- Time de suporte: assistente que monta, numa pasta de agentes, o time que analisa chamados (Zendesk, logs, código, SQL) e leva a correção até o PR,
  com uma base igual para todas as equipes e um perfil com o que é de cada uma.
- Conta do GitHub: login do `gh`/`git` da máquina ou token pessoal, para clonar e escolher repositórios.
- Hub do time (subaba **Hub do time** das abas Agentes e Skills): pastas por produto onde o time publica, avalia, comenta e instala agentes e skills. Opcional, com servidor próprio (abaixo).

Fora (não implementar):
- Gatilhos por evento (webhook, push, e-mail). A agenda é só por horário.
- Conectores de e-mail, Slack e afins.
- Servidor próprio ou sincronização em nuvem para os dados do app. Tudo é local; o compartilhamento é pelo Git.
  Única exceção: o hub do time, opcional, que só guarda os agentes e as skills publicados, as notas e os comentários.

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
  - Esquerda: trilho de abas na ordem Agentes, Skills, Workflows, Agenda, Projetos, Logs, Ambientes, Qualidade e Navegador (o foco é criar agentes e workflows; as conversas por projeto vêm depois, e o app abre em Agentes), lista do item selecionado abaixo, botão "Carregar" fixo no rodapé com indicador de atualização disponível.
  - Direita: conteúdo. Projetos → chat com seletor de agente ou workflow. Agentes → formulário. Workflows → lista de passos reordenável.
  - As abas Agentes e Skills têm duas subabas acima da lista: **Minhas pastas** (padrão) e **Hub do time** (`Selection.hubKey`).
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
logs: erros          # opcional: erros | prevencao | consulta (contexto e ferramentas dos logs do Kibana)
sonar: sim           # opcional: apontamentos do SonarQube do projeto ligado à pasta
navegador: sim       # opcional: navegador embutido (ou leitura, ou { modo: leitura, sites: [empresa.zendesk.com] })
chrome: sim          # opcional: Claude in Chrome (extensão do Chrome do usuário; só no motor Claude)
casos: sim           # opcional: base de casos da pasta (casos_buscar, caso_ler, caso_gravar)
limite: { acoes: 80 }  # opcional: teto de ações por turno (5 a 1000)
---
Instruções do agente...
```

Ferramentas do AgentOps para os agentes (servidor MCP `agentops_ferramentas`, mesmo esquema do navegador: HTTP em `127.0.0.1`,
token por turno, código em `src/core/agent-tools.ts`):
- `logs:` (qualquer modo) dá `logs_erros`, `logs_erro`, `logs_abrangencia`, `logs_buscar` (busca ao vivo no Kibana cadastrado, já mascarada)
  e `versao_cliente` (`src/core/logs/agent-tools.ts`). `logs: consulta` não injeta nada no começo: o agente consulta quando precisar.
- `casos: sim`: base de casos em `casos/<id>.md` na raiz da pasta de agentes (vai junto no Enviar, a equipe vê os casos resolvidos;
  `src/core/cases.ts`). `caso_gravar` mascara dados pessoais e some no nível `leitura`.
- `limite: { acoes: N }`: conta cada ação do agente principal (subagentes não contam); passou, o AgentOps para o turno e avisa
  ("continue" segue na mesma sessão).
- As pastas das skills do agente vão ao CLI como pastas extras (`--add-dir` no Claude): os arquivos de apoio são lidos sem pedir.
  A pasta `skills/` da pasta do agente também vai, para o agente criar ou editar uma skill nova ali.

Skills como `/nome` (ponte de skills, `src/core/skill-bridge.ts`, só no Claude):
- A cada turno o runner monta uma pasta temporária (`<tmp>/agentops-skills/<uuid>/.claude/skills/`) e a passa com `--add-dir`: o CLI carrega
  as skills de `.claude/skills` das pastas extras com o nome curto, então `/nome` roda pelo próprio Claude Code, como no terminal.
  Entram as skills das pastas de agentes (a da mesma pasta primeiro) e, quando o turno roda numa conta do AgentOps (`CLAUDE_CONFIG_DIR`
  próprio, que não enxerga `~/.claude`), as de `~/.claude/skills` (fora as que a conta já tem), os comandos de `~/.claude/commands`
  (plugin `claude-da-maquina`) e os plugins de `~/.claude/plugins/installed_plugins.json` ligados para o usuário ou instalados para a pasta
  do projeto (`--plugin-dir`). Os plugins sincronizados da organização e os MCPs de `~/.claude.json` não entram (o arquivo guarda segredos).
- Cada skill é uma junção (Windows) ou link para a pasta real. Skill sem `description` não seria carregada pelo CLI: vai uma cópia do SKILL.md
  com nome e descrição e o caminho da pasta real. Apagar a pasta do turno remove só os links (`removeTree` usa `lstat`); pastas de turnos
  com mais de um dia são apagadas na próxima vez.
- A pasta real da skill chamada no começo da mensagem entra no `--add-dir` (arquivos de apoio sem pedir). O link não libera a pasta real:
  o CLI resolve o caminho, então ler o apoio de outra skill pede o cartão de leitura.
- No Codex (e sem a ponte) a skill do AgentOps chamada com `/nome` continua indo nas instruções do turno (`extraSkillsInstructions`).
- O evento `init` do CLI traz as skills carregadas: o runner guarda (`nativeSkills`) e o menu "/" da conversa lista as que não são do AgentOps
  ("do Claude").

Permissão: é de quem usa a máquina, não do agente. Um único nível por máquina (tela de Contas, dados locais, padrão `editar`) vale para todos os agentes e workflows. O frontmatter do agente não tem esse campo; `permissao:` em arquivo antigo é ignorado.
- `leitura`: claude `--permission-mode dontAsk` + `--allowedTools` com as ferramentas de leitura (`CLAUDE_LEITURA_TOOLS`, com `Skill`) e as do AgentOps
  (navegador, logs, casos) + `--disallowedTools Write Edit MultiEdit NotebookEdit Bash PowerShell`, codex `--sandbox read-only`. Gravar e rodar
  comandos é negado sem perguntar. Não usar `plan`: o modo plan recusa as ferramentas MCP (navegador, logs), e o agente agendado não conseguia usar o navegador.
  O `--disallowedTools` é o que segura as skills: o `allowed-tools` de uma skill chamada com `/nome` libera ferramentas por cima do modo
  (testado: no `dontAsk`, uma skill com `allowed-tools: Write` gravava). Sem a ferramenta no turno, nada libera (`CLAUDE_BLOQUEADAS`).
- `editar`: claude `acceptEdits` + `--disallowedTools Bash PowerShell` (e uma nota nas instruções: sem terminal, peça o nível Comandos), codex `workspace-write`.
- `comandos`: claude `acceptEdits` + `--allowedTools Bash PowerShell` (no Windows os comandos vão pela PowerShell), codex `workspace-write`.
- `total`: claude `--dangerously-skip-permissions`, codex `--dangerously-bypass-approvals-and-sandbox`.
- Em `editar` e `comandos` o Claude roda com `--permission-prompts host --permission-prompt-tool stdio`: o que o Claude Code perguntaria no terminal
  chega ao AgentOps como `can_use_tool` e vira um cartão no chat (regras puras em `src/engine/host-permissions.ts`, `claudeHostDecision`):
  - `AskUserQuestion` (pergunta de uma skill ou do agente): cartão **O agente perguntou**, com as opções e um campo livre; a resposta volta ao CLI
    (`updatedInput.answers`) e não vira mensagem da conversa (pode ter dado sensível). Espera 10 minutos; sem resposta ou "Dispensar", o agente
    recebe a negativa e pode encerrar com um bloco `pergunta`.
  - Gravação (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`) em caminho protegido (`.claude/skills`, `.claude/agents`...) ou fora das pastas da conversa:
    **Aprovar gravação**.
  - Leitura (`Read`, `Glob`, `Grep`, `LS`) fora das pastas da conversa: **Aprovar leitura**. Aprovar aplica só a sugestão de sessão do CLI (a pasta,
    até o fim do turno; as de `localSettings`/projeto gravariam arquivo e nunca vão) e o AgentOps libera as próximas leituras nela no mesmo turno.
    Nunca libera inteira a pasta de usuário, a raiz do disco, `~/.claude`, `~/.codex`, `~/.agentops` ou `~/.ssh`.
    **Leitura liberada** (Contas, `leituraLiberada` nos ajustes, só desta máquina; `parseReadFolders`): pastas lidas sem cartão, inclusive nos agendamentos
    (como `~/.claude/minha-skill`, a configuração de uma skill). Entram no turno como já aprovadas (`readDirs`); as mesmas pastas proibidas acima são
    recusadas ao salvar, e `isSensitivePath` continua valendo dentro delas. No `leitura` (`dontAsk` com `Read` liberado) o Claude já lê fora das pastas sem perguntar.
  - Outra ferramenta (MCP registrado na conta, web): **Aprovar ferramenta**, só aquela vez.
  - Comando (`Bash`, `PowerShell`): só no nível `comandos` (os da lista de aprovação e os que o próprio CLI ainda quer confirmar); no `editar`, negado.
  - Credenciais nunca, nem com aprovação (`isSensitivePath`): `.credentials.json`, `.claude.json`, arquivos da raiz de `~/.claude`, `~/.codex`, `~/.agentops`
    e da pasta da conta, as pastas das contas fora de `skills/` e `plugins/`, `~/.ssh` e os bancos do AgentOps; `Grep` na pasta de usuário ou de configuração também.
  Mesmo fluxo e mesma fila da aprovação de comandos (um cartão por vez por conversa; 2 minutos, ou 10 numa pergunta). No `leitura` não há cartões.
- O que a permissão recusou no turno (`permission_denials` do resultado) aparece numa mensagem da conversa, com a dica de como liberar (`denialText`).
  O que a pessoa negou ou dispensou num cartão não entra (o motor tira pelo `tool_use_id`): não foi a permissão da máquina.
- Enquanto um cartão espera, a linha de atividade da conversa diz "Esperando a sua resposta…".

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
    motor: codex                      # override opcional: outro motor que o do agente
    modelo: sonnet                    # override opcional (também: esforco)
    instrucao: |                      # opcional: texto normal, sem variáveis
      Teste a correção e descreva o que validou.
    recebe: [pedido, anterior]        # opcional; este é o padrão
```

Workflow, campos do passo:
- `agente` (obrigatório), `motor`, `modelo`, `esforco`.
- `motor`: `claude` ou `codex`, só quando o passo deve rodar em outro motor que o do agente. Nesse caso o modelo e o
  esforço do agente não valem (são do motor dele): o passo usa os próprios ou o padrão do motor escolhido.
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
  1. Rodando workflow: override do passo; senão o modelo do agente, ou o padrão do motor quando o passo usa outro motor.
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
- Conversa: o uso de cada resposta (contexto = entrada + cache, saída e ações) e o total da conversa aparecem no chat. **Nova fase** abre uma
  conversa nova no mesmo projeto e alvo, com o rascunho de passagem (último texto do agente e o pedido para ler a ficha com `caso_ler`).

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

## Navegador embutido

- Código: regras puras em `src/shared/browser.ts`; servidor MCP e ferramentas em `src/core/browser/` (`mcp.ts`, `tools.ts`); abas, scripts da página
  e IPC em `src/main/browser.ts` e `src/main/browser-scripts.ts`; interface em `src/renderer/src/components/browser/BrowserPane.tsx` e `src/renderer/src/lib/browser.tsx`.
- As abas moram no processo principal: cada uma é um `WebContentsView` na partição `persist:navegador` (logins guardados neste computador, separados do
  navegador do sistema). A interface mede a área da página e manda a posição (`browserLayout`); a view fica por cima dessa área.
- A view nativa fica por cima de todo o DOM. Menu, diálogo ou paleta que cruzam a área (portais no `body`) chamam `browserCover`: a página vira uma foto
  e a view sai da frente até fecharem. Arrastar a borda do painel usa o mesmo caminho (uma camada no `body`).
- Sessão: user agent sem `Electron/` e sem o nome do app (SSO), permissões negadas (fora copiar e tela cheia), pop-ups `window.open` na mesma sessão
  (login por janela) e os outros viram abas. Ctrl+L/T/W/R, F5, Alt+setas e Ctrl+Shift+I funcionam com o foco na página.
- Agentes: frontmatter `navegador: sim` ou `navegador: { sites: [empresa.zendesk.com] }` (o domínio vale para os subdomínios; sem lista, qualquer http/https).
  A cada turno de um agente com navegador, o runner pede um acesso (`browserAccess`) e o libera no fim do turno, inclusive em pausa e workflow.
  O acesso é um servidor MCP HTTP em `127.0.0.1` (porta aleatória, JSON-RPC, uma resposta JSON por pedido) com um token por turno, só no ambiente do CLI
  (`AGENTOPS_MCP_AGENTOPS_NAVEGADOR_TOKEN`). Pedido com `Origin` ou com `Host` errado é recusado.
  - Claude: `--mcp-config` com `Authorization: Bearer ${...}` e `mcp__agentops_navegador` em `--allowedTools` (no nível total não precisa).
  - Codex: `-c mcp_servers.agentops_navegador.url=...` e `bearer_token_env_var` (depois de `exec`; antes de `app-server`). **Ainda não testado com o CLI de verdade.**
- Ferramentas (nomes em português): `abas`, `abrir`, `ler`, `elementos`, `captura`, `rolar`, `historico`, `requisicao` (GET com a sessão, rodando na página),
  `esperar`, `fechar_aba` e, fora do nível `leitura`, `clicar`, `digitar`, `escolher` e `tecla`. No nível `leitura` essas quatro nem aparecem e são recusadas no servidor.
  Texto da página vai marcado como dado, nunca instrução; saídas são cortadas (com `inicio` para continuar). Campos de senha são recusados.
  Os scripts rodam num mundo isolado; cookies e tokens nunca voltam para o agente.
- A aba do agente: a que ele indicou, senão a última que usou no turno, senão a última da conversa; `ler` sem aba usa a ativa, `abrir` sem aba cria uma.
  Site fora da lista é recusado antes de qualquer ação.
- Interface: "Mostrar a aba que o agente usa" (`seguir`, padrão ligado) troca a aba visível e abre o painel na conversa do agente. "Parar" recusa as
  próximas ações daquele acesso até o turno acabar. Favoritos e `seguir` ficam em `navegador` nos ajustes. "Limpar dados de navegação" apaga cookies e cache da partição.
- Claude in Chrome: `chrome: sim` no agente passa `--chrome` ao Claude e libera `mcp__claude-in-chrome` (no nível `leitura`, só as ferramentas
  de leitura: abas, navegar, ler a página, procurar, console e rede). Usa a extensão no Chrome do usuário, com os logins dele, então o Chrome
  precisa estar aberto com a extensão. No Codex não existe: o turno roda sem ele e avisa na conversa.
- O frontmatter só restringe: `navegador: leitura` (ou `modo: leitura`) tira `clicar`, `digitar`, `escolher`, `tecla` e `baixar` mesmo fora do nível `leitura`.
- Regras da máquina (menu do navegador, **Regras dos agentes...**, em `navegador.regras` nos ajustes; nunca no frontmatter):
  - `consultas`: endereços onde o agente pode fazer POST de leitura com a sessão (`consulta`: Kibana `/internal/search/es`, Grafana, WIQL do Azure DevOps).
    Só caminho exato (o `*` vale um trecho), sem parâmetros fora de uma lista segura (`QUERY_SAFE_PARAMS`). Qualquer outro POST é recusado.
  - `baixar`: `baixar` grava um arquivo do site (até 50 MB) dentro da pasta da conversa (padrão `downloads/`), com aprovação no chat a cada arquivo
    (mesmo cartão da aprovação de comandos; nível mínimo `editar`, total aprova sozinho, leitura nega; 2 minutos sem resposta = negado).
  - `mascarar`: troca CPF, CNPJ, PIS, e-mails e tokens no texto que o navegador devolve (`sanitize` dos logs). Imagens e arquivos não são mascarados.
- `anexo` lê um arquivo do site (até 15 MB): imagem volta como imagem, HTML vira texto com as imagens embutidas, texto em partes; binário pede `baixar`.

## Time de suporte (do chamado ao PR)

- "Montar o time de suporte" (barra lateral de Agentes e Workflows) abre um assistente em 6 passos (`SupportTeamDialog.tsx`): pasta e ponto de partida
  (o perfil já gravado na pasta, um perfil pronto ou em branco) e motor; Chamados e consultas; Código e versão; Correção e PR; Ferramentas (ferramentas
  da equipe e catálogo de produtos); Revisar (o que é novo, o que atualiza, o que já existe e fica, com a opção de substituir item a item, e as lacunas
  do perfil). Sem commit.
- Base genérica, igual para todas as equipes (`src/core/support-kit.ts`): skills `analise-de-chamado` (com `fontes/`, `metodo/` e `modelos/`),
  `sql-de-suporte` (com `dialetos.md`), `versao-da-correcao`, `parecer-tecnico`, `correcao-de-bug`, `revisao-de-codigo` e `pull-request`.
  O que é de cada equipe fica no **perfil** (`src/shared/support-profile.ts`): vira a skill `perfil-da-equipe`, com o `perfil.yaml` ao lado (de onde
  o assistente relê os valores). Ao atualizar, o `SKILL.md` do perfil é gerado de novo e a seção "Notas da equipe" fica como está.
  Ferramentas próprias de uma equipe sem modelo no AgentOps entram nas notas do perfil ou como skills extras na pasta dela.
- **Ferramentas da equipe** (`src/shared/support-tools.ts`, modelos em `resources/support-tools/<id>/`, lidos por `src/core/support-tools.ts`):
  skills opcionais com scripts, guias e dados (`verificador-de-sql`, `comparar-extracoes`, `validar-xml-api`,
  `consultar-requisitos`). A escolhida (`ferramentas:` no perfil) vira a skill `<id>` na pasta e entra só nos agentes de `agentes`;
  agente que já existe ganha a skill sem perder as edições (estado `atualiza` no plano). Desmarcar não apaga nada.
  O `SKILL.md` dos modelos não tem frontmatter (o AgentOps gera, com a `descricao` do catálogo) e usa `<pasta desta skill>` nos comandos.
  Os scripts rodam só no nível Comandos; o passo Ferramentas mostra o Python achado (`pythonStatus`, `src/main/python.ts`) e pode pôr
  `python`, `python3` e `py` na aprovação de comandos (aplicado só ao montar). Sem texto de cliente nem caminho de outra máquina nos modelos.
  O que é de uma equipe nas ferramentas fica em arquivos ao lado dos scripts, que começam vazios (`daEquipe` no catálogo): `config.json` e
  `colunas_confirmadas.txt` (verificador de SQL), `repositorios.json` e `pastas.md` (requisitos), `servicos/` e `dados/` (XML; o serviço
  `exemplo-pedidos` é fictício). Substituir a skill troca os scripts e nunca regrava esses arquivos.
- **Catálogo de produtos** (`produtos:` no perfil, equipes que atendem vários produtos): código, nome, apelidos, índices dos logs, repositório,
  dependências e notas. Vira a seção Produtos do `perfil-da-equipe` e o arquivo `produtos.md` ao lado; o método de contexto da análise manda
  achar o produto pelos apelidos.
- Perfis prontos em `src/shared/support-presets.ts`: em branco (`DEFAULT_PRESET`), um produto no GitHub e vários produtos no Azure DevOps. Só
  convenções (branch, commit, PR, campos do log): nenhum endereço, organização, produto, conta, token ou login de pessoa. Um perfil de uma
  equipe de verdade fica no `perfil.yaml` da pasta dela, nunca aqui.
- Agentes (`src/core/support-team.ts`), todos com `perfil-da-equipe`: `analista-de-chamados`, `verificador-de-versao`, `revisor-de-parecer`,
  `redator-de-parecer`, `implementador-de-correcao` e `revisor-de-codigo` (mais as skills das ferramentas escolhidas, em quem as usa).
- Workflows: `analise-de-chamado`, `chamado-ate-pr`, `corrigir-e-abrir-pr`, `parecer-de-bug` e `triagem-de-chamados`.
  `chamado-ate-pr`: análise, versão (`correcao_existe`), revisão (e uma volta se devolvida), implementação com o plano confirmado por `pergunta`,
  revisão de código (e uma volta), commit/push/PR e, se não implementou, o parecer. Implementa só `desfecho: bug` revisado e sem correção existente
  (campo sem resposta conta como diferente).
- Implementar e abrir o PR pedem uma conversa num projeto cuja pasta é o repositório do código e o nível **Comandos**: push e `gh pr create` /
  `az repos pr create` passam pela aprovação. As skills mandam `git add` por caminho (nada de `chamados/`, `downloads/` ou `.agentops/` no commit),
  nunca criar issue, nunca commitar em branch protegida e nenhuma marca de IA no commit, no PR e no branch.

## Hub do time (agentes e skills)

- Subaba **Hub do time** das abas Agentes e Skills, um hub para cada tipo no mesmo servidor. `Selection.hubKey`: `inicio` (vitrine), `meus`, `p:<produto>` ou
  `a:<id>`. A aba continua `agentes` ou `skills`, então o histórico e o F5 valem; um item (`a:`) abre sempre na aba do tipo dele (`tipoOfId`), e a
  lateral lembra a última tela do hub de cada aba. Sem servidor cadastrado ou sem conexão, a subaba avisa e nada mais no app muda.
- Tipos (`HubTipo`): `agente` e `skill`. Ids: agente `<produto>--<nome>`; skill `skill:<produto>--<chave>` (`skillKey`: minúsculas, sem acento, `-`).
  As telas são as mesmas, parametrizadas pelo tipo (`HUB_TXT` em `src/renderer/src/lib/hub.tsx` guarda os textos com o gênero de cada um).
  A skill não tem rosto: usa um ladrilho com o ícone do assunto e a cor do nome (`SkillGlyph` em `parts.tsx`).
- Código: protocolo e regras puras em `src/shared/hub.ts` (`HUB_PROTOCOLO`, limites, `packageProblems`, `scanSecrets`, ordem e selos); servidor em `src/hub/`
  (`store.ts` e `server.ts`, só `node:http` e `node:sqlite`, sem dependências; TypeScript que o Node roda direto); entrada `scripts/hub.ts`;
  pacote e instalação em `src/core/hub.ts`; ponte em `src/main/hub.ts`; interface em `src/renderer/src/components/hub/` e `src/renderer/src/lib/hub.tsx`.
- Servidor: `npm run hub`. Variáveis `HUB_PORTA` (4317), `HUB_HOST` (127.0.0.1; `0.0.0.0` abre para a rede), `HUB_DADOS` (`~/.agentops-hub`, banco `hub.db`)
  e `HUB_TOKEN` (opcional, exigido como Bearer).
- Servidor cadastrado por cada pessoa na janela **Servidor do hub** (`HubServerDialog`, `hubSaveServer`/`hubForgetServer`): o endereço fica em `hub.url`
  nos ajustes (`normalizeHubUrl`) e o token no cofre (`segredo:hub`), nunca de volta para a interface. Trocar o endereço sem informar token apaga o
  anterior: o token de um servidor nunca vai para outro. Sem endereço (`configurado: false`), nada vai à rede. Nenhum endereço nem token no código.
  Só pelo código (`npm run dev`), `AGENTOPS_HUB_URL` e `AGENTOPS_HUB_TOKEN` valem por cima do cadastrado (`devHub`, `fixo` no status).
  Conexão que não chega a abrir é tentada mais uma vez (uma VPN às vezes perde uma); queda no meio do pedido, só nas leituras.
  API JSON em `/api`: `saude`, `produtos`, `destaques?tipo=`, `agentes` e `skills` (busca, ordem, autor; motor só em agentes), `agentes/:id` e `skills/:id`
  (+ `pacote`, `instalacoes`, `avaliacao`, `comentarios`) e `comentarios/:id`. Id de skill na rota de agentes (ou o contrário) dá 404.
  Pedido com cabeçalho `Origin` é recusado (página web não fala com o hub). Protocolo 2: app e servidor de versões diferentes não se falam.
- Banco: tabela `itens` (com `tipo`, único por tipo, produto e nome) e as filhas (`versoes`, `avaliacoes`, `comentarios`, `instalacoes`) pela coluna `item`;
  `PRAGMA user_version = 2`. Banco da versão de testes, anterior às skills (tabela `agentes`), é recusado com o aviso de apontar outro `HUB_DADOS`.
- Identidade: em desenvolvimento, o login da máquina vai nos cabeçalhos `x-hub-usuario` e `x-hub-nome`, declarado pelo próprio app, sem conferência.
  Antes de abrir o hub para a rede, trocar `identify()` em `src/hub/server.ts` por um login de verdade. O `HUB_TOKEN` só barra quem não tem o token.
- Pastas de produto: as mesmas para agentes e skills. Começam com os produtos de `HUB_PRODUTOS_INICIAIS`; qualquer pessoa cria outra ("Nova pasta de produto").
  A contagem vem por tipo (`HubProduct.por`), e a pasta de um produto avisa quando também tem itens do outro tipo.
- Pacote de agente: `agents/<nome>.md` (o arquivo do agente como está) e `skills/<skill>/...` das skills que ele usa (da mesma pasta primeiro).
  Pacote de skill: só `skills/<pasta>/...`, com o SKILL.md (uma pasta, sem agente; ao instalar, o SKILL.md tem de ter o mesmo nome). Só texto,
  até 150 arquivos, 512 KB por arquivo e 2 MB no total; o caminho é conferido no servidor e de novo ao instalar. Antes de enviar, `scanSecrets` bloqueia
  tokens e senhas e avisa CPF, CNPJ e e-mail. Item com script aparece marcado no card e no plano de instalação.
- Relacionados (`relacionados` no detalhe): a página de um agente liga às skills dele publicadas no hub (pelo nome, a mesma pasta de produto primeiro);
  a de uma skill mostra os agentes publicados que a usam.
- Versões: só quem publicou manda versão nova ou tira do hub; o mesmo nome no mesmo produto e tipo, de outra pessoa, é recusado.
  **Remover do hub** fica à vista para o autor: no menu de cada card de "Publicados por você" e no topo da página do item, com um diálogo que diz o
  que some (versões, notas, comentários e contagem de instalações) e que as cópias instaladas e a do autor ficam.
  Nota de 1 a 5 (uma por pessoa; 0 tira), comentários com um nível de resposta (só o autor apaga). Instalação conta uma vez por pessoa, versão e dia.
- Vitrine (uma por tipo): **Em alta** (`trendScore`: instalações da semana, nota bayesiana, comentários e novidade), **Mais bem avaliados** (`bayesNota`, média com
  3,5 de partida e peso 3) e **Chegaram agora**, sem repetir item entre as prateleiras. Selos de `badgesOf`: em alta, novo, bem avaliado, atualizado.
- Instalar, em dois passos como o time de suporte: plano (cada item novo, igual ou diferente) e gravação. Grava em `.agentops/` da pasta escolhida
  (na raiz num repositório no formato antigo), sem commit; o que é diferente só é trocado se marcado. O registro fica em `hub:instalados` nos ajustes
  (id, tipo, versão, pasta e o endereço do hub; a lista mostra só os do hub configurado), que liga o "versão nova disponível". O instalado é um arquivo
  comum: o frontmatter não ganha campo do hub. Depois de instalar, o agente abre na conversa e a skill no editor.
- Ajustes: `hub` guarda o endereço e o nome mostrado (sem ele, o nome sai do login).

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
