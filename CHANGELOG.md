# Changelog

## 0.20.0

- Hub do time: a janela **Servidor do hub** cadastra o endereço e o token do servidor do seu time. O token fica cifrado neste computador e nunca vai para outro endereço: trocar o servidor apaga o anterior. Sem servidor cadastrado, a subaba explica como conectar ou subir um (`npm run hub`), e nada é pedido à rede.
- Uma conexão com o hub que a rede perde antes de abrir é tentada mais uma vez, em vez de mostrar "sem conexão" na hora.
- Hub do time: as pastas iniciais de um servidor novo são por área (Suporte, Backend, Frontend, Dados e SQL, Infraestrutura e Vários produtos). Quem já tem um servidor continua com as pastas dele.
- Time de suporte: perfis prontos **Um produto no GitHub** e **Vários produtos no Azure DevOps**, só com convenções (branch, commit, PR e campos do log). Os endereços e os produtos são da sua equipe preencher.
- Time de suporte: as ferramentas leem a configuração da equipe em arquivos ao lado dos scripts (scripts de banco, repositórios de requisitos, serviços SOAP). Substituir uma ferramenta pela versão nova não apaga o que a equipe preencheu.

## 0.19.0

- Skills como `/nome`: a skill do AgentOps chamada no chat (`/configurar`, por exemplo) agora roda pelo próprio Claude Code, como no terminal, em vez de o Claude responder que o comando não está instalado.
- As skills, os comandos e os plugins que você já tem no Claude Code da máquina (`~/.claude`) passam a valer também nas contas do AgentOps, e o menu "/" da conversa mostra essas skills ("do Claude") depois do primeiro turno. Os MCPs cadastrados no Claude da máquina continuam de fora.
- Perguntas no meio do turno: quando uma skill ou o agente faz uma pergunta com opções, aparece o cartão **O agente perguntou** na conversa. A resposta volta direto para o agente, sem virar mensagem. Antes, a pergunta era recusada e o agente achava que não havia ninguém acompanhando.
- Leitura fora das pastas da conversa (um arquivo de configuração em `~/.claude/...`, por exemplo) pede **Aprovar leitura** em vez de ser recusada. Aprovar libera a pasta até o fim do turno. Arquivos de login e de credenciais continuam bloqueados, mesmo com aprovação.
- Outras ferramentas que o Claude Code pediria para confirmar (um MCP da conta, uma página da web) pedem **Aprovar ferramenta**.
- Segurança: no **Só leitura** e no **Editar**, uma skill com `allowed-tools` não libera mais gravar arquivos (Só leitura) nem rodar comandos (os dois níveis). Antes, uma skill chamada com `/nome` conseguia gravar mesmo no Só leitura.
- No **Editar**, o agente sabe que não há terminal e diz qual comando rodar e que o nível **Comandos** libera.
- A linha de atividade da conversa diz "Esperando a sua resposta…" enquanto um cartão aguarda, e não fica mais presa em "Iniciando o Claude Code…".
- A notificação do Windows de uma pergunta no meio do turno diz "precisa de você" e mostra a pergunta (antes dizia "aguarda aprovação").
- **Leitura liberada** (Contas): pastas que os agentes leem sem o cartão Aprovar leitura, inclusive nos agendamentos, em que ninguém aprova. Serve para a configuração que uma skill guarda fora do projeto, como `~/.claude/minha-skill`. Vale só nesta máquina; a pasta de usuário, `~/.claude` inteira, `~/.agentops` e `~/.ssh` não entram, e os arquivos de login e de credenciais continuam bloqueados.
- Agenda: nos níveis Editar e Comandos, uma execução agendada que pedir leitura fora das pastas ou outra ferramenta agora espera o cartão por 2 minutos, e uma pergunta espera 10, antes de seguir com a negativa. Para rodar sem ninguém, cadastre em Leitura liberada as pastas que o agente lê fora do projeto e evite skills que fazem perguntas.

## 0.18.0

- Hub do time: **Remover do hub** à vista para quem publicou, no menu de cada card de **Meus no hub** e no topo da página do agente ou da skill. Antes de remover, um aviso mostra o que sai junto (versões, notas, comentários e instalações) e lembra que quem já instalou continua com os arquivos.
- Permissões: no nível **Editar** (e no **Comandos**), gravar num lugar que o Claude Code protege, como `.claude/skills`, ou fora das pastas da conversa agora pede **Aprovar gravação** no chat, em vez de ser recusado em silêncio. O agente também pode criar uma skill nova na pasta `skills/` da pasta dele.
- Permissões: quando a permissão desta máquina recusa alguma coisa no turno, a conversa mostra o que foi recusado e como liberar.
- Só leitura: o agente usa o navegador embutido, os logs e a base de casos sem esbarrar na permissão. Antes, o modo de leitura do Claude Code recusava essas ferramentas, e o agendamento parava nelas.
- Agentes: opção **Claude in Chrome** na seção Navegador (`chrome: sim`), para o agente usar a extensão no seu Chrome, com os logins dele. Só no motor Claude, com o Chrome aberto e a extensão ligada.
- As mudanças de permissão usam opções novas do Claude Code e foram testadas com a versão 2.1.355. Se um agente passar a falhar logo no começo do turno, atualize o Claude Code (`claude update`).

## 0.17.0

- Agentes e Skills: subaba nova **Hub do time** nas duas abas, ao lado de **Minhas pastas**. É uma vitrine compartilhada, com uma pasta por produto, uma para os agentes e outra para as skills, no mesmo servidor:
  - **Publicar** um agente leva junto as skills que ele usa; publicar uma skill leva a pasta dela inteira (o SKILL.md e os arquivos de apoio). Antes de enviar, o AgentOps mostra o pacote, recusa tokens e senhas e avisa sobre CPF, CNPJ e e-mail. Só quem publicou manda versão nova ou tira do hub. Também dá para publicar pelo menu de um agente ou de uma skill da lista.
  - **Notas e comentários**: nota de 1 a 5 (uma por pessoa), comentários com resposta e a distribuição das notas. Os itens aparecem em **Em alta**, **Mais bem avaliados** e **Chegaram agora**, com selos.
  - **Instalar** copia para uma pasta de agentes sua, sem commit, mostrando antes o que é novo, igual ou diferente. Depois, o agente abre na conversa e a skill no editor. **Meus no hub** lista o que foi instalado nesta máquina e avisa quando sai versão nova.
  - A página de uma skill mostra os agentes publicados que a usam; a de um agente leva às skills dele que também estão no hub. A pasta de um produto avisa quando tem itens do outro tipo.
  - O servidor do hub é um programa à parte (`npm run hub`, na pasta do código do AgentOps). O endereço fica em **Servidor do hub**.

- Workflows: cada passo pode rodar em outro motor que o do agente. No seletor de modelo do passo, o Claude e o Codex ficam liberados; trocar o motor grava `motor:` no passo e o agente continua com o motor dele nas outras conversas. Voltar ao motor do agente tira o campo. Quem ainda estiver numa versão anterior ignora o `motor:` e roda o passo no motor do agente: atualize o time antes de enviar um workflow com passo em outro motor.

## 0.16.0

- Time de suporte: passo novo **Ferramentas** no assistente, com skills prontas para ligar com um clique:
  - **Verificador de SQL**: confere o script antes de ir ao DBA (comandos proibidos, rótulo, backup e transação, tabelas e colunas que não existem);
  - **Comparar extrações**: lê a planilha devolvida pelo DBA e prova a paridade entre a produção e a base de simulação;
  - **Validar XML da API**: valida o XML enviado a um serviço SOAP contra o WSDL e as regras da documentação, e gera o esqueleto de um request;
  - **Consultar requisitos**: busca a regra documentada em repositórios Git ou SVN, para separar bug de comportamento esperado.
  Cada uma vira uma skill na pasta, com os scripts e os guias ao lado, e entra só no agente que a usa. Um agente que já existe ganha a skill sem perder o que a equipe mudou nele.
- Time de suporte: o passo Ferramentas mostra se o Python foi encontrado, o nível de permissão atual e a opção de pedir aprovação antes de cada script Python.
- Time de suporte: **Catálogo de produtos** para equipes que atendem vários produtos: o agente acha o produto do chamado pelo nome que o cliente usa e olha os índices, o repositório e as dependências dele.

## 0.15.0

- App: uma cópia só aberta por vez. Abrir o AgentOps de novo pelo atalho ou pela barra de tarefas traz a janela que já está aberta, em vez de subir uma segunda cópia com a própria janela, agenda e coleta de logs.
- Navegador embutido: aba nova **Navegador** no trilho, com abas, barra de endereço, favoritos e os logins guardados neste computador (separados do navegador do sistema). Serve para os agentes usarem sites onde você já entrou, como o Zendesk, para analisar vários chamados.
  - No agente, a seção **Navegador** liga o acesso (`navegador: sim`) e, se quiser, limita os sites (`navegador: { sites: [empresa.zendesk.com] }`). O domínio vale também para os subdomínios.
  - O agente abre, lê, rola, clica, digita e consulta o site com a sessão aberta (no Zendesk, direto em `/api/v2`). Campos de senha são recusados. Com a permissão **Só leitura**, ele não clica, não digita e não aperta teclas.
  - Em qualquer conversa, o botão do globo (ou Ctrl+Shift+B) abre o navegador ao lado do chat. Quando o agente da conversa começa a usar o navegador, o painel abre sozinho e mostra o que ele está fazendo, com **Parar** para recusar as próximas ações dele naquele turno.
  - Modelo novo de agente: **Analista de chamados**.
  - Codex: ligado pela mesma via do Claude Code, mas ainda não testado com o CLI de verdade.
- Navegador: **Regras dos agentes** no menu do navegador, valendo para todos os agentes desta máquina:
  - consultas liberadas: buscas que usam POST mas só leem (Kibana, Grafana, WIQL do Azure DevOps), com sugestões prontas para o site da aba aberta;
  - baixar arquivos: o agente pede e você aprova cada download no chat; o arquivo vai para a pasta da conversa;
  - mascarar dados pessoais no texto que o navegador devolve aos agentes.
- Navegador: o agente lê anexos (imagens, HTML com prints, textos) e pode ficar em **Só leitura neste agente**, mesmo com a permissão da máquina maior.
- Agentes: na seção de logs, **Consultar quando precisar** dá ao agente ferramentas para buscar erros, abrangência e a versão de um cliente nos logs, sem carregar nada no começo.
- Agentes: **Base de casos** guarda uma ficha por chamado na pasta de agentes (vai junto no Enviar), para o time achar casos parecidos e retomar análises.
- Agentes: **Limite de ações por turno**: passou, o AgentOps para o turno e avisa; "continue" segue de onde parou.
- Agentes: os arquivos de apoio das skills (guias, modelos) são lidos sem pedir permissão.
- Conversa: uso de cada resposta (contexto, saída e ações) e o total da conversa. **Nova fase** abre uma conversa nova já com o resumo da anterior, para análises longas não ficarem caras.
- Time de suporte: **Montar o time de suporte** abre um assistente que monta, na pasta escolhida, o time que analisa chamados do Zendesk e leva a correção até o PR:
  - a base (skills de análise, SQL, versão da correção, parecer, correção, revisão de código e PR) é igual para todas as equipes;
  - o que é de cada equipe (Zendesk, Kibana, versão dos clientes, banco, repositório, branch, commit e modelo de PR) fica no perfil, que vira a skill `perfil-da-equipe` e vai junto no Enviar;
  - abrir o assistente de novo começa do perfil gravado e mantém as notas da equipe;
  - antes de gravar, a lista do que é novo e do que já existe (com a opção de substituir item a item);
  - agentes analista de chamados, verificador de versão, revisor de parecer, redator de parecer, implementador de correção e revisor de código;
  - workflows **chamado-ate-pr** (analisa, revisa, implementa com o plano aprovado por você, revisa o código e abre o PR), **corrigir-e-abrir-pr**, **analise-de-chamado**, **parecer-de-bug** e **triagem-de-chamados**. Implementar e abrir o PR pedem o nível Comandos e uma conversa no projeto do código.

## 0.14.0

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
