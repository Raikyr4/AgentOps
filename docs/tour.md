# Tour pelo AgentOps

Um passeio pelas telas do AgentOps, na ordem das abas do app: primeiro agentes, skills e workflows, depois as conversas, os logs e a qualidade. Cada print tem marcações numeradas; a lista abaixo de cada um explica o número correspondente.

> Todos os prints usam dados fictícios: a equipe "Ana Dev", os projetos `vendas-api` e `portal-web`, a empresa "EMPRESA" e clientes inventados.

Sumário:

1. [Entrar](#1-entrar)
2. [Visão geral](#2-visão-geral)
3. [Pastas de agentes](#3-pastas-de-agentes)
4. [Agentes](#4-agentes)
5. [Skills](#5-skills)
6. [Workflows](#6-workflows)
7. [Agenda](#7-agenda)
8. [Conversas](#8-conversas)
9. [Logs](#9-logs)
10. [Ambientes](#10-ambientes)
11. [Qualidade (SonarQube)](#11-qualidade-sonarqube)
12. [Contas, permissão e uso](#12-contas-permissão-e-uso)
13. [Carregar](#13-carregar)

---

## 1. Entrar

![Tela de entrada com usuário e senha da máquina](images/tour/01-entrar.png)

O AgentOps entra com o usuário desta máquina. Não há cadastro, conta própria nem servidor.

1. **Usuário**: já vem preenchido com o usuário do Windows (`DOMINIO\usuario`). Também aceita `usuario@empresa.com`.
2. **Senha**: a mesma do Windows. O AgentOps pede ao próprio Windows para conferir a senha (logon de rede) e não guarda a senha em lugar nenhum: ela não vai para disco, log ou linha de comando.
3. **Lembrar neste computador**: na próxima vez o app abre direto, enquanto o usuário do sistema for o mesmo. Para sair, use **Sair** em Contas.
4. **Entrar**: confere com o Windows. Se a senha estiver errada, a conta bloqueada ou a senha vencida, a mensagem diz qual foi o caso.

No macOS e no Linux não há senha: entra só o usuário do sistema.

## 2. Visão geral

![Conversa aberta, com as abas, a lista de conversas e o painel de contexto](images/tour/03-visao-geral.png)

1. **Abas**: Agentes, Skills, Workflows, Agenda, Projetos (as conversas), Logs, Ambientes e Qualidade. O app abre em Agentes.
2. **Projetos e conversas**: cada projeto é uma pasta do computador, com as conversas dela. Dá para fixar e buscar.
3. **Tarefas e ações**: a lista de tarefas do agente e os comandos que ele rodou. Clique para abrir.
4. **Arquivos alterados**: abre o diff do que o agente mudou.
5. **Contexto da conversa**: onde o agente roda (pasta, branch, motor e modelo), os agentes que participaram e as alterações.
6. **Enviar e Carregar**: aparecem numa conversa cujo projeto tem agentes (`.agentops/`) e está no Git. Enviar publica só os agentes, skills e workflows alterados em `.agentops/`, no branch atual. Carregar faz o `git pull` do branch, que traz também o código do remoto (ver [Carregar](#13-carregar)).
7. **Uso das contas**: um anel por conta, com quanto ainda resta do limite.
8. **Contas**: logins do Claude Code e do Codex, GitHub, permissão e sessão.

No topo de cada tela ficam **voltar**, **avançar** e **recarregar**, como num navegador. Atalhos: Alt+Seta para a esquerda ou para a direita, os botões laterais do mouse e F5. O histórico guarda a tela, os filtros e o período dos logs. Recarregar relê os dados da tela; um formulário em edição continua como está.

## 3. Pastas de agentes

![Agentes agrupados por pasta e o campo Pasta no formulário de um agente novo](images/tour/02-pastas.png)

Não é preciso escolher repositório para usar o AgentOps. Cada agente, skill e workflow mora numa pasta, escolhida no formulário ao criar. Numa pasta de projeto, os arquivos ficam em `.agentops/` dentro dela; se o projeto está no Git, quem clonar o projeto já recebe os agentes. Pela aba Agentes, o agente trabalha na pasta onde mora.

1. **Repositório da equipe**: uma pasta só de agentes, compartilhada entre projetos. O número avisa que há commits novos no remoto; o ponto laranja, alterações ainda não enviadas. Carregar, Enviar, Abrir pasta e Tirar da lista ficam no menu do grupo.
2. **Pasta do projeto**: os agentes que moram no próprio projeto, em `.agentops/`. O mesmo nome pode existir em duas pastas: numa conversa do projeto vale o agente da pasta do projeto.
3. **Adicionar pasta**: usar uma pasta do computador, clonar o repositório da equipe pela URL (com o GitHub conectado, dá para escolher da lista) ou criar um do zero.
4. **Pasta**: onde o arquivo vai ficar. Lista as pastas de agentes e os projetos; "Outra pasta..." escolhe qualquer uma. Depois de criado, a pasta fica fixa.

## 4. Agentes

### Formulário do agente

![Formulário do agente com rosto, nome, motor e instruções](images/tour/10-agente-form.png)

1. **Rosto do agente**: forma, cor e humor. Só visual, para achar o agente rápido. Logo abaixo, a **Pasta** onde ele mora (fixa depois de criado).
2. **Nome**: o nome vira o arquivo (`agents/backend.md`); o nome de exibição aparece na lista e no chat.
3. **Motor, modelo e esforço**: Claude Code ou Codex. Vale nos workflows e é o padrão no chat.
4. **Instruções**: o texto que o agente recebe em toda conversa.
5. **Salvar**: grava o arquivo na pasta do agente. Para os outros receberem, use Enviar no menu da pasta.

### Agentes que caçam e previnem bugs

![Seção Missão de produção com os modos de logs e a prévia do contexto](images/tour/11-agente-logs.png)

Com o Kibana cadastrado em Logs, um agente pode receber os erros de produção junto com as instruções.

1. **Modo**: **Sem logs**; **Caçar bugs** (recebe os erros priorizados, com stack, ambientes, versões e amostras mascaradas, e propõe correções); **Prevenir bugs** (recebe os arquivos e classes que mais aparecem nos erros e revisa os fluxos em volta).
2. **Janela**: de quantas horas para trás (24 h a 30 dias).
3. **Quantos erros**: o máximo de erros no contexto.
4. **O que entra nas instruções**: a prévia exata do que o agente vai receber agora.

No arquivo do agente isso fica como `logs: erros` ou `logs: prevencao`. Se os logs não puderem ser lidos, o agente roda assim mesmo, com um aviso.

## 5. Skills

![Skills agrupadas por pasta e o editor de uma skill](images/tour/12-skills.png)

1. **Skills agrupadas por pasta**: cada pasta mostra as suas skills, lidas de `skills/<nome>/SKILL.md` (em `.agentops/` numa pasta de projeto) e de `plugins/<plugin>/skills/`. A skill nova vai para a pasta escolhida no campo Pasta.
2. **Descrição**: o agente decide pela descrição se a skill vale para o pedido.
3. **Conteúdo**: o `SKILL.md`. Skill nova começa com um esqueleto (Quando usar, Procedimento, Regras, Resultado esperado).
4. **Quem usa**: os agentes que têm essa skill e o caminho do arquivo.

## 6. Workflows

![Editor de workflow com respostas, condição e o que cada passo recebe](images/tour/13-workflow-editor.png)

1. **Respostas do passo**: campos que o agente devolve no fim, com tipo `sim/não`, `número`, `opções` ou `texto`.
2. **Condição**: resumo da condição do próximo passo, por exemplo "se corrigido é sim e arquivos > 0".
3. **O que recebe**: pedido do chat, saída do passo anterior e respostas anteriores. Sem marcar nada, recebe pedido e saída anterior.
4. **Só roda se**: regras com **todas** ou **alguma**. Campos, operadores e valores saem de listas, sem nada digitado à mão.

O Carregar e a execução avisam quando uma regra usa um campo que nenhum passo anterior responde ou um valor que não combina com o tipo.

## 7. Agenda

![Agendamento do workflow caca-bugs nos dias úteis às 9h](images/tour/14-agenda.png)

1. **Quem responde e projeto**: um agente ou workflow, rodando na pasta de um projeto.
2. **Pedido**: vai na conversa como se você tivesse digitado.
3. **Quando**: horários fixos ou intervalo (5 min a 12 h, com faixa do dia), nos dias escolhidos.
4. **Ligado e recuperar**: com **Recuperar horário perdido**, um horário perdido com o app fechado roda uma vez ao abrir (nunca a fila toda).
5. **Histórico**: as últimas execuções, cada uma com link para a conversa.
6. **Rodar agora**: dispara na hora.

A agenda só roda com o AgentOps aberto. Cada disparo abre uma conversa nova ("nome · dd/mm HH:MM"). Se a execução anterior ainda estiver rodando, a nova é pulada. Comando que pede aprovação espera 2 minutos e é negado se ninguém aprovar.

## 8. Conversas

### Nova conversa

![Campo de pedido com quem responde, conta, modelo e pasta](images/tour/04-nova-conversa.png)

1. **Pedido**: descreva a tarefa. Dá para anexar arquivos pelo clipe, arrastar arquivos, colar um print e digitar `/` para escolher uma skill.
2. **Quem responde**: Claude Code ou Codex direto, um agente da equipe ou um workflow.
3. **Conta**: qual login usar. "Conta automática" usa a conta padrão do motor e troca perto do limite, se essa opção estiver ligada.
4. **Modelo e esforço**: no chat, o modelo escolhido aqui vale mesmo para um agente; o agente entra com as instruções e as skills dele.
5. **Pasta do projeto**: o agente sempre roda nesta pasta.

### Quem responde

![Menu com agentes, workflows e o modo Planejar](images/tour/05-quem-responde.png)

1. **Agentes das pastas**: os agentes de todas as pastas, com o motor de cada um. Quando o nome se repete, aparece a pasta; a marca fica no agente que responde (o da pasta do projeto primeiro).
2. **Workflows**: sequências de agentes, com o número de passos.
3. **Planejar**: o Claude ou o Codex lê o projeto (só leitura) e sugere um workflow que já existe ou propõe um novo com os agentes da equipe.

### Workflow no chat

![Workflow de dois passos com as respostas do primeiro passo](images/tour/06-workflow-chat.png)

1. **Passo 1**: cada passo aparece com o agente e o número do passo.
2. **Respostas do passo**: campos que o agente devolveu (por exemplo `corrigido: sim`, `arquivos: 2`). Os próximos passos usam esses campos nas condições.
3. **Passo 2**: recebe o pedido original e a saída do passo anterior. Um passo com condição falsa é pulado.
4. **Fila do workflow**: a situação de cada passo. Dá para refazer o último pedido a partir de um passo.

### Pergunta do agente

![Cartão com a pergunta do agente e as opções de resposta](images/tour/07-pergunta.png)

1. **Pergunta**: o agente pode parar e perguntar. A fila fica aguardando você.
2. **Opções**: clique numa opção ou escreva a resposta no campo de mensagem. A conversa continua na mesma sessão.

### Planejar

![Proposta de workflow com o resumo editável](images/tour/08-planejar.png)

1. **Workflow proposto**: o workflow e os agentes de cada passo.
2. **Resumo editável**: o que vai como pedido para o workflow. Ajuste antes de rodar.
3. **Usar este**: revalida a proposta e roda o workflow. Para um workflow novo, o botão é **Criar e usar**: o YAML é gravado em `.agentops/` na pasta do projeto, sem commit.

### Aprovação de comandos

![Comando git push esperando aprovação](images/tour/09-aprovacao.png)

1. **Comando que pede aprovação**: no nível **Comandos**, os prefixos da lista (por padrão `git push`, `gh pr create` e `az repos pr create`) param e mostram o comando inteiro e a pasta.
2. **Aprovar**: libera só esta tentativa.
3. **Negar**: nega. Cancelar, fechar a janela ou deixar passar 2 minutos também nega.

## 9. Logs

### Painel

![Painel de logs com filtros, totais, gráfico por hora e radar de achados](images/tour/15-logs-painel.png)

1. **Período e coleta**: o painel abre na semana atual (de segunda a domingo, no horário de Brasília). A faixa do período fica fixa no topo: atalhos Hoje, Esta semana, 7 dias, 30 dias e Mês atual, setas para o período anterior e o seguinte e, clicando nas datas, um intervalo. **Coletar** busca os erros novos; a coleta automática roda no intervalo configurado, com o app aberto.
2. **Filtros**: busca por exceção, mensagem, método ou arquivo; menus de ambiente, severidade, categoria, versão e fonte; agrupar com stack ou só pela mensagem; só os novos. Os filtros rodam no banco local, sem consultar o Kibana de novo.
3. **Indicadores**: ocorrências, tipos de erro, erros novos, ambientes afetados (e clientes) e média por hora. Cada um mostra a variação contra o período anterior de mesma duração. Não há taxa de erro porque só os erros são coletados.
4. **Volume por severidade**: barras por hora (até 7 dias) ou por dia, empilhadas em crítica, alta, média e baixa. Clicar numa barra abre aquele dia; clicar na legenda filtra a severidade.
5. **Por severidade, por categoria e por ambiente**: clique numa linha para filtrar. A categoria vem de regras sobre a exceção, a mensagem e o stack (banco de dados, rede, tempo esgotado, acesso, nulo, dados, arquivo, recursos, configuração, concorrência, código, negócio, alerta).
6. **Quando acontece**: mapa de calor com o dia da semana e a hora. Clicar numa célula mostra só os erros daquela hora.
7. **Radar de achados**: o que merece atenção, com uma nota de prioridade.
8. **Erros do período**: a lista paginada, por frequência ou por impacto (severidade x alcance em ambientes e clientes). O ícone de cada erro é o escolhido para ele, para o tipo ou para a categoria; sem escolha, vale o da categoria e, em "Outros", o da severidade.
9. **Montar o time**: pede a pasta e cria nela, sem commit, os agentes `cacador-de-bugs` e `revisor-preventivo` e o workflow `caca-bugs` (só os que faltarem).

Tipos de achado:

| Achado | Quando aparece |
|---|---|
| Erro novo | uma assinatura que nunca tinha aparecido |
| Regressão | o erro surgiu num ambiente depois que a versão mudou e só ocorre na versão nova |
| Pico | um ambiente com muito mais ocorrências que a mediana |
| Espalhando | o erro chegou a mais ambientes de produção |
| Só em homologação | o erro ainda não chegou à produção |
| Versões divergentes | servidores do mesmo ambiente em versões diferentes |

Novo, pico, regressão e canário esperam 48 h de histórico. Erro novo, regressão e "só em homologação" geram notificação.

### Filtro de ambiente

![Menu de ambiente com o nome do cliente, a sigla e o tenant](images/tour/16-logs-filtros.png)

1. Cada ambiente aparece com o nome do cliente, a sigla e o tenant quando o ambiente tem um único cliente no cadastro ("Doceria Pão Ltda - loja-sul - tenant emp7"). O menu tem busca e mostra a contagem de cada um.

### Um erro

![Detalhe de um erro com o achado, o alcance, os frames e onde acontece](images/tour/17-logs-erro.png)

1. **Por que virou achado**: no caso de regressão, de qual versão para qual o ambiente passou e o `git log` entre elas.
2. **Alcance**: ocorrências, ambientes, clientes e versões na janela. Clicar num card abre a lista de cada um, com quantidade, porcentagem e última vez; os clientes aparecem pelo nome. Acima ficam a categoria e a severidade do erro.
3. **Frames do seu código**: só os frames do projeto, sem os de bibliotecas. Eles formam a assinatura junto com a exceção.
4. **Onde acontece**: ambientes, versões, servidores e clientes, com contagem. Logo abaixo ficam amostras com CPF, CNPJ, e-mail, senhas e tokens mascarados.
5. **Mandar para agente**: abre uma conversa no projeto com o erro e o pedido escolhido, e marca o achado como "Em análise".
6. **Situação**: Novo, Visto, Em análise, Corrigido ou Ignorado. O ícone ao lado (sino cortado) silencia o erro: vira regra de ruído.
7. **Ícone**: escolhe o ícone do erro num conjunto curado, só para este erro, para todo o tipo de exceção ou para toda a categoria. **Padrão** volta ao ícone seguinte na ordem (tipo, categoria, severidade).

### Configurar o Kibana

![Configuração do Kibana com conexão, fontes e campos](images/tour/18-logs-config.png)

1. **Kibana ou Elasticsearch**: o AgentOps só lê. Kibana usa `POST /internal/search/es`; Elasticsearch usa `/<índice>/_search`.
2. **Usuário e senha**: com usuário, Basic; só a senha, ApiKey. A senha vai para o cofre do sistema e nunca volta para a tela nem para os agentes.
3. **Testar conexão**: confere o endereço e a credencial antes de salvar.
4. **Fontes de logs**: um padrão de índice por fonte. É o índice que escolhe quais logs entram; o apelido ao lado só identifica a fonte nas telas e não filtra nada. Para filtrar por um campo do log (por exemplo `fonte: vendas`), use a consulta do [filtro da coleta](#filtro-da-coleta). Com índices mensais, use `{AAAA.MM}`: o AgentOps consulta só os meses da janela.
5. **Descobrir pelos logs**: lê um log real e sugere os campos. Os padrões seguem o ECS (`@timestamp`, `message`, `log.level`, `service.environment`...).
6. **Salvar**.

A coleta é incremental, em janelas de 1 hora, e relê os últimos 30 minutos para pegar logs atrasados. Os dados ficam em `logs.db`, na pasta do app.

### Retenção

Em **Configurar Kibana → Retenção**:

1. **Manter os logs por**: 7, 30, 45 (padrão) ou 90 dias, ou outro valor de 7 a 365.
2. **Limpeza automática**: liga ou desliga, e escolhe o intervalo (de 6 em 6 horas a uma vez por semana). Desligada, nada é apagado sozinho.
3. **Limpar agora**: apaga já o que passou do prazo salvo.

Antes de salvar um prazo menor, a tela mostra quantas ocorrências, amostras e tipos de erro vão sumir e desde quando. A exclusão não pode ser desfeita: os dados continuam no Kibana, mas a coleta não volta a buscá-los. A limpeza apaga em lotes pequenos, sem travar a coleta nem a tela.

### Apagar logs desta máquina

Logo abaixo da retenção, para apagar na hora:

1. **Apagar um período**: escolha um atalho (hoje, esta semana, 7 dias, 30 dias, mês atual) ou as datas. São dias inteiros no horário de Brasília. A janela mostra o que vai sair antes de confirmar.
2. **Apagar tudo**: todos os logs guardados na máquina de uma vez. Mostra o que vai sair e pede para digitar APAGAR. O arquivo do banco encolhe na hora.
3. **Últimas limpezas**: quando cada limpeza ou exclusão rodou, o trecho apagado e quantos registros saíram.

Ficam a configuração, a senha do Kibana, as regras de ruído, o cadastro de clientes, os ícones e o inventário. A coleta segue de onde parou, sem baixar de novo o que foi apagado. Os detectores (erro novo, pico, regressão, canário) voltam a esperar o histórico mínimo depois do trecho apagado. Enquanto uma coleta grava no banco, os botões esperam ela terminar.

### Filtro da coleta

![Filtro da coleta com ambientes fora e uma consulta como a do Kibana](images/tour/31-logs-filtro.png)

Coleta pesada demais? O filtro fica em **Configurar Kibana** e vai dentro da própria consulta ao Elasticsearch: o que não passa nem é baixado.

1. **Ambientes**: "Todos menos estes" tira da coleta os ambientes de teste ou suporte; "Só estes" coleta só os escolhidos. Escolha da lista ou digite o nome.
2. **Consulta**: a mesma sintaxe da barra do Kibana, em KQL simples ou Lucene (`not "Invalid object name"`, `host : *WEB*`). Termo sem campo procura na mensagem.
3. **Medir com o filtro**: conta os erros das últimas 24 h com e sem o filtro e mostra quanto a coleta deixa de baixar.

## 10. Ambientes

A aba Ambientes mostra clientes, versões e servidores vistos nos logs de erro. Ela não depende da coleta de erros: o botão de atualizar faz uma leitura própria, só de contagens, das últimas 24 horas. Quem não registrou erro nesse período não aparece; quem sumiu fica na lista por um tempo, marcado como sem atividade (servidores por 7 dias, clientes por 60 dias).

### Clientes

![Tabela de clientes com filtros e o detalhe de um cliente aberto](images/tour/19-ambientes-clientes.png)

1. **Clientes ou ambientes**: uma linha por cliente ou uma linha por ambiente.
2. **Filtros**: por tipo, linha de versão (5.4.0.12 entra na linha 5.4.0), situação e só com log recente.
3. **Cadastro**: importa um JSON com nomes de ambientes e clientes. Ele fica só nesta máquina.
4. **Detalhe do cliente**: a versão do ambiente, os servidores com a versão de cada um e os erros coletados.

### Um ambiente

![Ambiente selecionado na barra lateral, com o resumo acima da tabela](images/tour/20-ambientes-ambiente.png)

1. **Ambientes por tipo**: a barra lateral agrupa pelo tipo do cadastro (sem tipo: Produção e Homologação).
2. **Resumo do ambiente**: versão, servidores ativos, clientes e erros.
3. **Ver erros do ambiente**: abre a tela abaixo.
4. **Todos os clientes**: volta para a lista completa.
5. **Servidores fora da versão**: servidores de outro tipo, ou do mesmo tipo, em outra versão.
6. **Busca e filtros**: por nome, alias, tenant, ambiente ou servidor.

### Erros do ambiente

![Erros, servidores e versões de um ambiente com deploy pela metade](images/tour/21-ambientes-erros.png)

1. **Versões diferentes no mesmo ambiente**: aviso de possível deploy pela metade.
2. **Servidores**: cada servidor com a versão e o número de erros.
3. **Versões**: quando cada versão apareceu e sumiu nos logs.
4. **Clientes com erro**: tenants com mais erros, e quando foi o último.
5. **Erros do ambiente**: os erros mais frequentes ali.

### Como as versões e os nomes são montados

- **Campos**: em Logs, Configurar Kibana, preencha Ambiente / cliente, Servidor, Versão e Tenant / empresa. Campo vazio deixa a coluna vazia. Se o nome do cliente vier como "123 - Nome da empresa", o AgentOps separa o código do nome.
- **Tipos de servidor** (opcional): uma regra por linha, `TIPO = expressão regular`, comparada com o nome do servidor. A primeira que combinar vale; `ignorar` tira o servidor da lista. O primeiro tipo define a versão do ambiente.

  ```
  ignorar = AUTH
  WEB = -WEB-
  SER = .
  ```

- **Versão do ambiente**: a mais comum entre os servidores ativos (log nas últimas 48 h) do primeiro tipo, por fonte de logs. "desde" é a primeira vez que o AgentOps viu essa versão; "antes de" quer dizer que ela já estava lá na primeira leitura.
- **Situação**: **Em dia** (mesma versão), **Deploy dividido** (versões diferentes no mesmo ambiente e tipo), **Sem atividade recente** (nenhum log em 48 h) e **Sem logs** (está no cadastro, nunca apareceu).
- **Cadastro** (opcional): dá nome aos ambientes, agrupa por tipo e lista clientes que ainda não geraram log.

  ```json
  {
    "ambientes": [{ "id": "SUL", "nome": "Loja Sul", "tipo": "Privada", "nomes": ["loja-sul"] }],
    "clientes": [{ "ambiente": "SUL", "tenant": "7", "nome": "Doceria Pão Ltda", "alias": "doceria" }]
  }
  ```

  `id` é a sigla; `nomes` são os valores do campo Ambiente nos logs (o próprio `id` já conta); em cada cliente, `ambiente` e `nome` são obrigatórios, e `tenant` e `alias` ajudam na busca.
- **Nomes nos menus**: "Nome do cliente - SIGLA - tenant N" quando o ambiente tem um único cliente no cadastro; nos demais casos, "Nome do ambiente - SIGLA".

A mesma explicação está no app, em **Ajuda > Ambientes e versões**.

## 11. Qualidade (SonarQube)

> **Em desenvolvimento.** A integração com o SonarQube ainda não foi testada com um servidor real: os prints abaixo usam um servidor
> simulado com dados fictícios (a empresa "Acme"). Pode ter falhas e vai ser melhorada conforme o uso.

### Visão geral

![Aba Qualidade com o resumo dos projetos do SonarQube](images/tour/26-qualidade-visao.png)

O AgentOps lê, só para consulta, os projetos que o SonarQube da equipe já analisa, e guarda uma cópia da última análise nesta máquina.

1. **Resumo dos projetos**: quantos estão ligados, quantos têm o quality gate reprovado, bugs e vulnerabilidades abertos e quantos arquivos estão no risco combinado.
2. **Cartão do projeto**: quality gate, notas de confiabilidade, segurança e manutenibilidade, cobertura de testes e quantos arquivos estão em risco.
3. **Projetos ligados às pastas**: cada projeto do Sonar fica ligado à pasta do repositório no computador.
4. **Sincronizar e configurar**: a sincronização roda sozinha no intervalo escolhido, só com o app aberto. Projeto cuja análise não mudou não é baixado de novo.

### Um projeto

![Projeto com o quality gate reprovado e o risco combinado com os logs](images/tour/27-qualidade-projeto.png)

1. **Por que o quality gate reprovou**: as condições que falharam, com o valor e o limite.
2. **Notas e medidas**: confiabilidade, segurança, manutenibilidade, cobertura, duplicação e hotspots.
3. **Abas**: risco combinado, apontamentos, hotspots de segurança e arquivos sem teste.
4. **Risco combinado**: arquivos que aparecem no stack dos erros do Kibana e que, no Sonar, têm bug, vulnerabilidade, hotspot ou pouca cobertura. Os do topo são onde um agente de prevenção rende mais. **Agente** abre uma conversa só com aquele arquivo.
5. **Mandar para agente**: abre uma conversa num projeto do AgentOps com o resumo do Sonar e o pedido escolhido.

### Apontamentos

![Apontamentos abertos com filtros de tipo, gravidade e busca](images/tour/28-qualidade-apontamentos.png)

1. **Filtros**: tipo (bug, vulnerabilidade, code smell), gravidade mínima e busca pela mensagem, regra ou arquivo.
2. **Apontamento**: gravidade, mensagem do Sonar, arquivo, linha e regra. O link abre o apontamento no SonarQube.

### Configurar o SonarQube

![Configuração com endereço, token, projetos ligados a pastas e intervalo](images/tour/29-sonar-config.png)

1. **Conexão**: endereço do SonarQube (ou do SonarCloud, com a organização) e um token de usuário, que vai para o cofre do sistema e nunca chega aos agentes. **Testar conexão** confere o token sem salvar.
2. **Projetos**: **Buscar projetos no SonarQube** lista os projetos que o token enxerga e sugere a pasta de cada um pelo `sonar-project.properties`, pelo nome da pasta ou do repositório.
3. **Sincronização**: a cada 1, 6, 12 ou 24 horas, ou só manual.

### No agente: ambientes de cliente e SonarQube

![Agente com ambientes escolhidos, SonarQube ligado e a prévia do contexto](images/tour/30-agente-sonar.png)

1. **Ambientes**: o agente recebe só os erros, as amostras e os pontos quentes dos ambientes de cliente escolhidos. Se eles não tiverem erro na janela, o agente é avisado e não recebe os erros dos outros clientes. Sem escolha, valem todos.
2. **Usar o SonarQube**: o agente recebe o quality gate, as notas, as regras que mais aparecem, o risco combinado e os apontamentos abertos do projeto.
3. **Projeto, tipos e gravidade**: sem projeto escolhido, vale o projeto ligado à pasta onde a conversa roda. Os tipos e a gravidade mínima filtram os apontamentos.
4. **O que entra nas instruções**: a prévia exata do contexto do Sonar.

No arquivo do agente isso fica como `logs: { modo: prevencao, ambientes: [loja-sul, atacado-oeste] }` e `sonar: { tipos: [BUG, VULNERABILITY, CODE_SMELL], severidade: CRITICAL }`. O modelo **Guardião da qualidade** já vem com os dois ligados.

## 12. Contas, permissão e uso

### Contas

![Contas com a sessão, os logins do Claude Code e do Codex e o GitHub](images/tour/22-contas.png)

1. **Sessão**: o usuário da máquina que entrou. **Sair** apaga o "Lembrar".
2. **Contas do Claude Code**: cada conta é uma pasta de login separada do CLI. A estrela marca a padrão. O AgentOps chama o login oficial (`claude auth login`) e só confere o status: nunca lê os tokens.
3. **Conta do Codex**: o mesmo, com `codex login`.
4. **GitHub**: o `gh` já logado na máquina ou um token pessoal (guardado no cofre). Vale para clonar, Carregar e Enviar; os agentes não recebem o token.

### Permissão e aprovação

![Nível de permissão, prefixos de aprovação e troca automática de conta](images/tour/23-contas-permissao.png)

1. **Nível de permissão**: vale para todos os agentes e chats desta máquina; não vem do arquivo do agente.

   | Nível | Claude Code | Codex |
   |---|---|---|
   | Só leitura | `--permission-mode plan` | `--sandbox read-only` |
   | Editar arquivos | `acceptEdits` | `workspace-write` |
   | Editar e rodar comandos | `acceptEdits` + Bash e PowerShell | `workspace-write` |
   | Total | sem permissões | sem aprovações nem sandbox |

2. **Prefixos que pedem aprovação**: no nível Comandos, cada comando com um desses prefixos pede aprovação. Nos níveis Só leitura e Editar arquivos, eles são bloqueados.
3. **Troca de conta no limite**: passou do limite escolhido na janela de 5 horas, o AgentOps roda noutra conta logada do mesmo motor.

### Uso

![Anel de uso de uma conta por crédito](images/tour/24-uso.png)

1. Passe o mouse num anel para ver o uso da conta. Durante uma resposta, o anel se atualiza com o uso que o próprio Claude Code informa, sem consulta a mais. Ao abrir o app, ou com a consulta ao servidor falhando, o anel mostra a última leitura e de quando ela é. Numa conta por assinatura, o anel mostra a janela de 5 horas e a semanal; numa conta por crédito, o saldo em dólar ("US$ 412,50 usados de US$ 500,00").

## 13. Carregar

![Resumo do que chegou com o Carregar](images/tour/25-carregar.png)

**Carregar** faz `git pull` na pasta, recarrega a lista e mostra o que mudou. Fica no menu de cada pasta na barra lateral de Agentes e, numa conversa de projeto com agentes, no rodapé. O número avisa quantos commits novos há no remoto. Numa pasta de projeto, o AgentOps recusa Carregar se houver código alterado fora de `.agentops/`, e recusa Enviar se houver commits de código ainda não enviados.

1. **O que mudou**: agentes, skills e workflows novos ou alterados.
2. **Commits recebidos**: os commits que chegaram.

