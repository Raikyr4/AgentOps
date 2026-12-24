<p align="center">
  <img src="resources/icon.png" alt="AgentOps" width="96">
</p>

<h1 align="center">AgentOps</h1>

<p align="center">
  App desktop para times de devs trabalharem com agentes de IA versionados no Git.
</p>

<p align="center">
  <a href="https://github.com/Raikyr4/AgentOps/actions/workflows/ci.yml"><img src="https://github.com/Raikyr4/AgentOps/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg" alt="Licença: MIT"></a>
  <img src="https://img.shields.io/badge/Windows-0078D6?logo=windows&logoColor=white" alt="Windows">
  <img src="https://img.shields.io/badge/Claude%20Code-D97757?logo=claude&logoColor=white" alt="Claude Code">
  <img src="https://img.shields.io/badge/Codex-000000?logo=openai&logoColor=white" alt="Codex">
</p>

<p align="center">
  <a href="https://github.com/Raikyr4/AgentOps/releases/latest"><b>Baixar para Windows</b></a> ·
  <a href="#pastas-de-agentes">Pastas de agentes</a> ·
  <a href="#desenvolvimento">Desenvolvimento</a>
</p>

![Um workflow de dois agentes corrigindo um bug: o back-end corrige e o QA valida](docs/images/workflow.png)

Cada dev roda o AgentOps na própria máquina, com as próprias contas do **Claude Code** e do **Codex**.
Cada agente, skill e workflow mora numa pasta que você escolhe ao criar: a do próprio projeto ou a de um
repositório da equipe. Se a pasta está no Git, um clique em **Carregar** (`git pull`) e todo mundo está com a mesma versão.

## O que ele faz

- 💬 **Projetos e chats**: cada projeto aponta para uma pasta do computador, com chats separados.
  O agente roda naquela pasta pelo CLI oficial (`claude` ou `codex`) e a conversa continua de onde parou.
- 🤖 **Agentes**: instruções, skills, motor e modelo, gravados como `.agentops/agents/<nome>.md` na pasta escolhida.
  A barra lateral agrupa os agentes por pasta, como as sessões.
- 🔀 **Workflows**: sequências de agentes (`.agentops/workflows/<nome>.yaml`), com respostas estruturadas e passos condicionais.
- 👥 **Várias contas**: quantas contas de Claude Code e Codex quiser, cada uma com sua pasta de login.
  O AgentOps chama o login oficial e nunca lê os tokens.
- 🛡️ **Aprovação de comandos**: `git push`, abrir PR e outros prefixos que você escolher param e esperam sua aprovação no chat.
- 🎧 **Time de suporte**: um assistente monta os agentes que analisam chamados e levam a correção até o PR. O que é da sua
  equipe (sistemas, versão, commit, PR) fica num perfil, na pasta de agentes dela.
- 🏪 **Hub do time** (opcional): um servidor do próprio time para publicar, avaliar e instalar agentes e skills.
- 💾 **Tudo local**: sem nuvem. O compartilhamento é pelo Git; o hub, se o time quiser um, roda onde ele escolher.

Fora do escopo, de propósito: gatilhos por evento (webhook, push, e-mail), conectores (e-mail, Slack…) e sincronização em nuvem.

## Como funciona

```mermaid
flowchart LR
  subgraph equipe["Pasta de agentes (projeto ou repositório da equipe, no Git)"]
    A[".agentops/agents/*.md"]
    S[".agentops/skills/*/SKILL.md"]
    W[".agentops/workflows/*.yaml"]
  end
  subgraph maquina["Máquina de cada dev"]
    C["AgentOps"]
    CL["claude<br/>(suas contas)"]
    CX["codex<br/>(suas contas)"]
    P["Pasta do projeto"]
  end
  equipe -- "Carregar (git pull)" --> C
  C -- "salvar agente ou workflow" --> equipe
  C --> CL --> P
  C --> CX --> P
```

Um workflow é uma fila fixa de agentes. Cada passo pode devolver respostas (`sim/nao`, `numero`, opções)
e os passos seguintes usam essas respostas para decidir se rodam:

```mermaid
flowchart LR
  pedido(["Pedido no chat"]) --> b["backend<br/>corrigido? arquivos?"]
  b -- "corrigido = sim e arquivos > 0" --> q["qa<br/>status?"]
  b -. "senão: pulado" .-> fim(["Fim"])
  q -- "status = aprovado" --> r["revisor"]
  q -. "senão: pulado" .-> fim
  r --> fim
```

## Telas

<table>
  <tr>
    <td width="50%"><img src="docs/images/chat-agente.png" alt="Chat com um agente, com a lista de tarefas e os arquivos alterados"></td>
    <td width="50%"><img src="docs/images/agente.png" alt="Formulário do agente: rosto, nome, motor, modelo e instruções"></td>
  </tr>
  <tr>
    <td><b>Chat com um agente.</b> A lista de tarefas, as ações e os arquivos que ele alterou no turno.</td>
    <td><b>Agentes.</b> Rosto, motor, modelo, esforço, skills e instruções, gravados em <code>.agentops/agents/&lt;nome&gt;.md</code> na pasta escolhida.</td>
  </tr>
  <tr>
    <td><img src="docs/images/workflow-editor.png" alt="Editor de workflow com passos, respostas e condições"></td>
    <td><img src="docs/images/contas.png" alt="Contas do Claude Code e do Codex, permissão e aprovação de comandos"></td>
  </tr>
  <tr>
    <td><b>Workflows.</b> Passos reordenáveis, respostas e condições escolhidas em listas, sem digitar expressão.</td>
    <td><b>Contas.</b> Várias contas por CLI, a padrão de cada motor, o nível de permissão e os comandos que pedem aprovação.</td>
  </tr>
  <tr>
    <td><img src="docs/images/logs.png" alt="Painel de logs com totais, gráfico por hora e radar de achados"></td>
    <td><img src="docs/images/ambientes.png" alt="Clientes, ambientes, versões e servidores vistos nos logs"></td>
  </tr>
  <tr>
    <td><b>Logs.</b> Erros do Kibana agrupados por assinatura, com radar de regressão, pico, erro novo e versões divergentes.</td>
    <td><b>Ambientes.</b> Clientes, versões e servidores que aparecem nos logs, com aviso de deploy dividido.</td>
  </tr>
  <tr>
    <td><img src="docs/images/agente-logs.png" alt="Agente com a missão de caçar bugs a partir dos logs"></td>
    <td><img src="docs/images/agenda.png" alt="Agendamento de um workflow nos dias úteis"></td>
  </tr>
  <tr>
    <td><b>Caçar e prevenir bugs.</b> O agente recebe os erros priorizados (ou os pontos quentes do código) junto com as instruções.</td>
    <td><b>Agenda.</b> Um agente ou workflow roda sozinho nos horários escolhidos, com o app aberto.</td>
  </tr>
  <tr>
    <td><img src="docs/images/qualidade.png" alt="Projeto do SonarQube com quality gate e risco combinado com os logs"></td>
    <td><img src="docs/images/agente-sonar.png" alt="Agente com ambientes dos logs e apontamentos do SonarQube"></td>
  </tr>
  <tr>
    <td><b>Qualidade (em desenvolvimento).</b> Projetos do SonarQube ligados às pastas, com o risco combinado: arquivos que falham em produção e têm bugs ou nenhum teste. Ainda não testada com um servidor real.</td>
    <td><b>Contexto sob medida.</b> O agente recebe só os ambientes de cliente escolhidos e os apontamentos do Sonar do projeto.</td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/boas-vindas.png" alt="Primeira abertura: o AgentOps confere se o Claude Code e o Codex estão instalados e logados" width="70%"><br>
  <sub>Na primeira abertura, o AgentOps confere se os CLIs estão instalados e logados.</sub>
</p>

> Os prints usam dados fictícios de demonstração.

Para um passeio tela a tela, com cada função explicada, veja o [tour pelo AgentOps](docs/tour.md) ou o [Guia do AgentOps em PDF](docs/guia-do-agentops.pdf) (gerado do tour por `node scripts/gerar-guia.mjs`).

## Instalar

Baixe o instalador do Windows na página de [Releases](https://github.com/Raikyr4/AgentOps/releases).
O app se atualiza sozinho a partir das novas releases. No macOS e no Linux, por enquanto, rode a partir do código (abaixo).

Você precisa ter na máquina:

- Git, para compartilhar agentes pelo repositório do projeto ou da equipe (opcional).
- `claude` (Claude Code) e/ou `codex` instalados e logados.

### Entrar

O AgentOps entra com o usuário desta máquina, sem cadastro nem conta própria:

- No Windows, o campo Usuário já vem com `DOMINIO\usuario` (ou use `usuario@empresa.com`). Digite a senha do Windows: o AgentOps confere a senha com o próprio Windows e não guarda.
- No macOS e no Linux, entra direto com o usuário do sistema, sem senha.
- Com **Lembrar neste computador**, o app abre direto enquanto o usuário do sistema for o mesmo. **Sair** fica em Contas.

### Sem repositório obrigatório

Para entrar e para criar agentes não é preciso escolher repositório nenhum. No formulário de um agente, skill ou
workflow você escolhe a pasta onde ele mora: a de um projeto, uma pasta qualquer ou um repositório da equipe
(**Adicionar pasta** clona pela URL, usa uma pasta já clonada ou cria um do zero).

## Pastas de agentes

Este repositório tem só o código do AgentOps. Agentes, skills e workflows ficam nas pastas de quem usa:

```
<pasta-do-projeto>/.agentops/
  agents/       backend.md, qa.md
  skills/       <nome>/SKILL.md
  workflows/    corrigir-tarefa.yaml
```

- Num projeto com Git, o `.agentops/` vai junto no repositório: quem clonar o projeto já recebe os agentes dele.
- Um repositório só de agentes da equipe também serve, inclusive no formato antigo (`agents/` na raiz).
- Pela aba Agentes, o agente trabalha na pasta dele. Numa conversa de projeto, vale o agente da pasta do projeto
  quando houver dois com o mesmo nome.
- Num projeto, **Enviar** leva só o que está em `.agentops/` (para o branch atual; os colegas recebem quando o branch
  entrar). **Carregar** é um `git pull` do branch do projeto: traz também os commits de código do remoto, mas
  recusa rodar se houver código alterado localmente.

Um agente:

```markdown
---
nome: backend
motor: claude        # claude | codex
modelo: opus
skills: [backend, testes]
---
Instruções do agente...
```

Um workflow:

```yaml
nome: corrigir-tarefa
descricao: Corrige a tarefa e testa
passos:
  - agente: backend
    respostas:
      corrigido: sim/nao
  - agente: qa
    se: { corrigido: sim }
    instrucao: Teste a correção e descreva o que validou.
```

O formato completo (tipos de resposta, condições, `recebe`, overrides de modelo) está no [CLAUDE.md](CLAUDE.md).
Não coloque contas, tokens ou dados pessoais nas pastas de agentes.

## Hub do time (opcional)

O hub é um servidor pequeno, sem dependências, onde o time publica agentes e skills para os colegas instalarem.
Sem ele, o resto do AgentOps funciona igual. Para subir um, com o código do AgentOps e o Node 22.18 ou mais novo:

```bash
npm run hub                    # http://127.0.0.1:4317, só nesta máquina
```

| Variável | Para quê | Padrão |
| --- | --- | --- |
| `HUB_HOST` | `0.0.0.0` abre para a rede | `127.0.0.1` |
| `HUB_PORTA` | Porta | `4317` |
| `HUB_DADOS` | Pasta do banco (`hub.db`) | `~/.agentops-hub` |
| `HUB_TOKEN` | Exige este token de quem conecta | sem token |

No app, cada pessoa abre **Agentes → Hub do time → Conectar a um hub** e informa o endereço e o token.
O token fica cifrado no computador dela.

Antes de abrir o hub para outras máquinas:

- Defina um `HUB_TOKEN` longo e deixe o servidor numa rede interna ou VPN. Para usar pela internet, ponha um proxy com HTTPS na frente.
- **A identidade não é conferida.** O app declara o login da máquina, e o servidor acredita: quem tem o token pode se passar
  por outra pessoa. Serve para um time que se conhece, não para um serviço aberto.
- Agentes e skills rodam na máquina de quem instala. O plano de instalação mostra o que vem no pacote: leia antes de aceitar.

## Desenvolvimento

Requer Node 22.18 ou mais novo (testes e scripts rodam TypeScript direto).

```bash
npm install
npm run dev          # app com recarga automática
npm test             # testes offline, com CLIs falsos
npm run typecheck
npm run hub          # hub do time, para testar nesta máquina
npm run dist         # gera o instalador em dist/
```

Para testar o motor sem interface, usando a sua assinatura de verdade:

```bash
node scripts/try-engine.ts --engine claude --cwd ~/projetos/api "explique este projeto"
node scripts/try-engine.ts --engine claude --resume <id-da-sessão> "e os endpoints?"
node scripts/try-engine.ts --engine codex "rode os testes"
```

Contas pela linha de comando (ficam em `~/.agentops/accounts.json`, só na sua máquina):

```bash
node scripts/accounts.ts add claude conta-1 --dir ~/.claude   # reaproveita o login que você já tem
node scripts/accounts.ts add claude conta-2                   # conta nova
node scripts/accounts.ts login claude conta-2                 # abre o login oficial no navegador
node scripts/accounts.ts list
```

### Organização do código

| Pasta | O que tem |
| --- | --- |
| `src/engine` | Execução do `claude` e do `codex`: streaming, sessão, contas, login, aprovações |
| `src/core` | Pastas de agentes, workflows, runner, SQLite |
| `src/hub` | Servidor do hub do time (`npm run hub`) |
| `resources/support-tools` | Modelos das ferramentas do time de suporte (skills com scripts em Python) |
| `src/main`, `src/preload` | Processo principal do Electron e ponte com a interface |
| `src/renderer` | Interface em React + Tailwind |
| `test` | Testes com `node --test` e CLIs falsos em `test/fixtures` |

As decisões de produto e arquitetura estão no [CLAUDE.md](CLAUDE.md). As notas de versão ficam no [CHANGELOG.md](CHANGELOG.md).

## Contribuir

Issues e pull requests são bem-vindos. Veja o [CONTRIBUTING.md](CONTRIBUTING.md).
Para falhas de segurança, siga o [SECURITY.md](SECURITY.md).

## Licença

[MIT](LICENSE).

O AgentOps é um projeto independente, sem vínculo com a Anthropic ou a OpenAI.
Claude, Claude Code, Codex e as respectivas marcas pertencem aos seus donos.
O uso de cada CLI segue os termos da sua própria conta.
