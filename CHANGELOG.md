# Changelog

## Não publicado

- Logs: apagar os logs guardados na máquina na hora, sem esperar a retenção, em **Configurar Kibana → Apagar logs desta máquina**:
  - **Apagar um período**: atalhos (hoje, semana, 7 dias, 30 dias, mês atual) ou datas, com a prévia do que sai;
  - **Apagar tudo**: todos os logs de uma vez, com a prévia e a palavra APAGAR para confirmar. O arquivo do banco encolhe na hora.
  - A coleta segue de onde parou, sem baixar de novo o que foi apagado, e os detectores esperam juntar histórico depois do trecho apagado.
  - O histórico mostra cada exclusão com o trecho apagado.
- Logs: a coleta não trava mais quando um único segundo tem mais erros que uma página (4 mil). Antes, a fonte parava com "Mais de 4000 erros em ..." e não andava mais. Agora o segundo é dividido em milissegundos e, se um milissegundo sozinho passar de uma página, a busca pagina por posição até o limite do Elasticsearch (10 mil), avisando se algo ficar de fora.
- Logs: na tela de fontes, o nome virou "apelido", com o aviso de que ele não filtra nada: quem escolhe os logs é o índice, e filtrar por um campo do log (como `fonte: vendas`) é no filtro da coleta.

## 0.13.0

- Editor de workflows: "+ Condição" sempre clicável. Quando ainda não dá para criar a condição, o botão explica o motivo: primeiro passo, campo sem nome, só campos de texto ou nenhum passo anterior com respostas. Neste último caso há um atalho que pede ao passo anterior uma resposta sim/não. Um passo que vira o primeiro perde a condição.
- Logs: o painel abre na semana atual (segunda a domingo, horário de Brasília), com atalhos para hoje, 7 dias, 30 dias e mês atual, e um intervalo personalizado.
- Logs: painel novo:
  - indicadores com a variação contra o período anterior;
  - volume por severidade, por hora ou por dia;
  - distribuição por severidade e por ambiente;
  - mapa de calor dia da semana x hora;
  - lista paginada por frequência ou por impacto.
- Logs: clicar num gráfico filtra a lista.
- Logs: severidade derivada do nível do log, do tipo da exceção e da mensagem (crítica, alta, média, baixa), com filtro próprio.
- Logs: ícone por erro ou por tipo de erro, escolhido num conjunto curado. Sem escolha, usa o ícone da severidade.
- Logs: retenção configurável de 7 a 365 dias (padrão 45, o prazo de antes):
  - limpeza automática opcional e "Limpar agora";
  - confirmação com o que vai sumir antes de reduzir o prazo;
  - histórico das limpezas.

  A limpeza roda em lotes e não trava o banco.
- Logs: o `logs.db` ganha migrações versionadas (com volta), um resumo por dia que deixa os períodos longos até 10 vezes mais rápidos e índices de cobertura. Na primeira abertura depois de atualizar, o resumo é montado aos poucos, sem travar o app.
- Ambientes: ícone ou imagem opcional por cliente (PNG, JPEG ou WebP de até 2 MB, reduzida a 96 px). Sem escolha, mostra as iniciais.
- Pesquisa de bibliotecas para a análise dos logs em `docs/pesquisa-bibliotecas-logs.md`.
- Voltar, avançar e recarregar no topo de todas as telas. Atalhos: Alt+Seta, os botões laterais do mouse e F5. O histórico guarda a tela, os filtros e o período dos logs.
- Logs: cabeçalho e seletor de período maiores. A faixa do período fica fixa no topo e tem setas para o período anterior e o seguinte (semana, mês ou a mesma quantidade de dias).
- Logs: pré-categorização dos erros por regras (banco de dados, rede, tempo esgotado, acesso, nulo, dados, arquivo, recursos, configuração, concorrência, código, negócio, alerta). Cada categoria tem um ícone próprio, um filtro e uma distribuição no painel. O ícone pode ser trocado para a categoria inteira.
- Logs: na tela de um erro, os cards de ocorrências, ambientes, clientes e versões abrem uma lista com cada item, quantidade, porcentagem e última vez. Os clientes aparecem pelo nome (cadastro ou o que os logs trazem), por ambiente + tenant, e os valores "N/A" não contam mais. Os números dos cards contam todos (antes paravam em 20 ou 30).
- Ambientes: clientes do ambiente pelo nome, quando se sabe.

- Contas: o "+ Conta" abre o formulário com um nome livre já preenchido (dá para trocar) e a opção de usar uma pasta de login que já existe. O botão "avançado" saiu.
- Contas: "Renomear" no menu de cada conta. Só o nome muda: a pasta de login continua a mesma, e a conta padrão e os chats que usavam a conta passam para o nome novo.
- Licença MIT no arquivo `LICENSE`.

## 0.12.0

- O app passa a se chamar AgentOps, com logo nova: o A desenhado como fluxo (um nó distribui o trabalho para dois agentes; a travessa é o passo).
- Dados locais em `~/.agentops` e `%APPDATA%\AgentOps`; nos projetos, agentes, skills e workflows ficam em `.agentops/`. O instalador é `AgentOps-Setup-*.exe`.
- Guia do AgentOps em PDF (`docs/guia-do-agentops.pdf`), gerado do tour por `node scripts/gerar-guia.mjs`.

## 0.11.1

- Uso: os anéis passam a usar o uso que o próprio Claude Code informa a cada resposta, em tempo real e sem consulta a mais ao servidor.
  A releitura a cada minuto da 0.11.0 foi retirada: ela levava o servidor a recusar as consultas ("Não deu para ler o uso agora").
- Uso: a última leitura boa fica guardada; ao abrir o app, ou com a consulta falhando, o anel mostra essa leitura e de quando ela é.
  Janela que renovou desde então volta a zero. Sem nenhuma leitura, o quadro diz quando o app tenta de novo.
- Trilho: Agentes, Skills, Workflows e Agenda vêm primeiro; Projetos (as conversas) fica abaixo da Agenda, e o app abre em Agentes.

## 0.11.0

- Agentes: escolha dos ambientes de cliente cujos logs o agente recebe; sem erro neles, o agente é avisado e não recebe os dos outros.
- Integração com o SonarQube, em desenvolvimento (só leitura, token no cofre): aba Qualidade com quality gate, notas, apontamentos, hotspots e arquivos sem teste.
  Ainda não foi testada com um servidor SonarQube real, só com um servidor simulado e dados fictícios; pode ter falhas e vai ser melhorada.
- Risco combinado: arquivos que aparecem nos erros do Kibana cruzados com os bugs, vulnerabilidades e a cobertura do Sonar.
- Agentes com `sonar:` recebem a análise do projeto ligado à pasta; novo modelo "Guardião da qualidade".
- Logs: filtro da coleta (ambientes fora ou só alguns, e uma consulta como na barra do Kibana), aplicado no próprio Elasticsearch: o que não passa nem é baixado.
  "Medir com o filtro" mostra quantos erros a coleta deixa de baixar.
- Logs: a coleta roda numa thread à parte e não trava mais a janela.
- Uso: a conta que acabou de responder é relida em até 1 minuto (antes, a janela de 5 horas podia ficar parada em 100%). Retirado na 0.11.1.

## 0.10.2

- Logs: se uma fonte cair (tempo esgotado na VPN, conexão reiniciada), a outra continua; erros de conexão passageiros são tentados de novo até 4 vezes, e o andamento de uma coleta encerrada some da tela.
- Ambientes: avatares coloridos pela situação (em dia, deploy dividido, homologação, sem logs), versão da linha mais nova em destaque, contagem de erros com cor por intensidade e pontos coloridos nos filtros.

## 0.10.1

- Logs: a coleta grava cerca de 4 vezes mais rápido e a tela não trava durante a coleta (o andamento não relê os painéis, e cada aba lê só o que mostra).
- Radar: com a coleta parada, analisa até a última hora coletada e avisa; mostra quanto histórico falta e quais detectores já rodam.
- Gráfico por hora marca as horas sem coleta, que não são zero erros.
- Cores nos cartões, no gráfico e nos contadores da lista de erros.
- Menu Quem responde: a marca fica no agente que responde de fato, e o menu cresce antes de rolar.

## 0.10.0

- Criação do repositório da equipe do zero na tela inicial, já com as pastas de agentes, skills e workflows.
- Skill nova começa com um esqueleto: quando usar, procedimento, regras e resultado esperado.
- Menu de cada agente na lista com Configurar e Apagar.

## 0.9.1

- Código aberto sob a licença MIT, com README, guia de contribuição e política de segurança.
- Tela de Ajuda com primeiros passos, dúvidas frequentes e histórico de versões.
- Lista de tarefas do agente no chat, com a ação em andamento.

## 0.9.0

- Escolha da conta por conversa e indicação da conta em uso.
- Seleção de skills avulsas pelo menu `/` no chat.
- Prévia de imagens e suporte a anexos ao iniciar uma sessão.
- Painel lateral com informações da conversa do projeto.

## 0.8.2

- Indicadores de uso por conta, ícone atualizado e menu de agentes maior.

## 0.8.1

- Acesso direto às contas e aviso do nível de permissão nos chats.

## 0.8.0

- Anexos no chat e links clicáveis para arquivos.
- Nível de permissão definido por máquina.

## 0.7.0

- Modo Planejar para propor workflows.
- Perguntas que pausam o workflow até a resposta do usuário.
- Pedidos de aprovação de comandos direto no chat.
