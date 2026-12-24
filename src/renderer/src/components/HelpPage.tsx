import type { ReactNode } from 'react';
import { ArrowLeft, ChevronDown, CircleHelp } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { version } from '../../../../package.json';
import { Group } from './ui/settings';
import { HeaderTab, ViewHeader } from './ViewHeader';

const steps = [
  ['Conecte uma conta', 'Em Contas, verifique se o Claude Code ou o Codex está instalado e faça login no motor que você quer usar. Uma conta já basta para começar.'],
  ['Abra o projeto', 'Em Projetos, adicione a pasta onde o agente vai trabalhar. Use Nova sessão para começar uma conversa nessa pasta.'],
  ['Escolha quem responde', 'Selecione Claude Code ou Codex para conversar direto, um agente para usar as instruções da equipe ou um workflow para executar uma sequência de passos.'],
  ['Envie o pedido', 'Descreva o que você quer fazer. Use o clipe para anexar arquivos, arraste arquivos para o campo ou cole um print. Clique na miniatura para ampliar a imagem antes de enviar.'],
] as const;

const questions = [
  ['Como entro no AgentOps?', 'Com o usuário desta máquina. No Windows, o campo já vem com DOMINIO\\usuario: digite a senha do Windows, que o AgentOps confere com o próprio Windows e não guarda. No macOS e no Linux, entra direto. Com Lembrar neste computador, o app abre direto até você clicar em Sair, em Contas.'],
  ['Preciso de um repositório para usar o AgentOps?', 'Não. Cada agente, skill e workflow mora numa pasta que você escolhe ao criar: a de um projeto (em .agentops/ dentro dela), uma pasta qualquer ou um repositório da equipe. Para trazer um repositório da equipe, use Adicionar pasta na barra lateral de Agentes.'],
  ['Onde o agente trabalha?', 'Numa conversa de projeto, na pasta do projeto. Pela aba Agentes, na pasta onde o agente mora. Se dois agentes têm o mesmo nome em pastas diferentes, a conversa de projeto usa o da pasta do projeto.'],
  ['Como atualizo os agentes e workflows da equipe?', 'No menu da pasta na barra lateral (ou no rodapé da conversa do projeto), clique em Carregar: o AgentOps faz git pull e recarrega a lista. Num projeto, Enviar leva só o que está em .agentops/, para o branch atual. Carregar é o git pull do branch do projeto (traz também o código do remoto) e não roda se houver código alterado localmente.'],
  ['Como uso uma skill no chat?', 'Digite / no campo de mensagem e escolha uma skill da lista. O agente selecionado também recebe as skills vinculadas a ele. No motor Claude, a skill roda pelo próprio Claude Code, como no terminal: valem as skills das pastas de agentes e as que você já tem no Claude Code da máquina (as dela aparecem como "do Claude" no menu depois da primeira resposta).'],
  ['O agente fez uma pergunta ou pediu para ler um arquivo fora da pasta. E agora?', 'Nos níveis Editar arquivos e Comandos, o que o Claude Code perguntaria no terminal aparece como um cartão na conversa: O agente perguntou (escolha uma opção ou escreva a resposta), Aprovar leitura (libera a pasta do arquivo até o fim da resposta), Aprovar gravação ou Aprovar ferramenta. A resposta de uma pergunta vai direto para o agente; não digite senhas nem tokens nela. Arquivos de login e de credenciais nunca são lidos, nem com aprovação. Para um agendamento, em que ninguém aprova, cadastre em Contas > Leitura liberada as pastas que o agente lê fora do projeto (como a configuração de uma skill). No nível Editar não há terminal: se a skill precisa rodar um script ou um comando, suba para Comandos na tela de Contas.'],
  ['Por que o agente parou no meio do workflow?', 'Confira se o chat mostra uma pergunta ou um pedido de aprovação. Responda no cartão para continuar. Você também pode conferir o resultado e a situação de cada passo no chat.'],
  ['Por que o agente não consegue editar ou executar um comando?', 'Abra Contas e confira o nível de permissão da máquina. Esse nível vale para os chats e workflows. Se aparecer um pedido de aprovação, confira o comando antes de decidir.'],
  ['A coleta dos logs está demorando. O que faço?', 'Em Logs, Configurar Kibana, use o Filtro da coleta: tire os ambientes que não interessam (teste, suporte, homologação) ou escreva uma consulta como na barra de busca do Kibana, por exemplo not host:*TST* and not message:"Invalid object name". O filtro roda no Elasticsearch: o que não passa nem é baixado. Medir com o filtro mostra quantos erros a coleta deixa de baixar. Diminuir a Primeira coleta (horas para trás) também ajuda na primeira vez.'],
  ['O que é a aba Qualidade (SonarQube)?', 'É uma funcionalidade em desenvolvimento, ainda não testada com um servidor SonarQube real: pode ter falhas e vai ser melhorada. Ela lê, só para consulta, os projetos que o seu SonarQube já analisa. Em Conectar o SonarQube (depois, no botão de engrenagem), informe a URL e um token de usuário (guardado cifrado nesta máquina) e ligue cada projeto à pasta do repositório. O AgentOps mostra o quality gate, os apontamentos, os hotspots e o risco combinado com os erros do Kibana. Um agente com Usar o SonarQube recebe esse resumo junto com as instruções.'],
  ['O que é o Hub do time?', 'É a subaba Hub do time, nas abas Agentes e Skills: um lugar compartilhado, com uma pasta por produto, onde o time publica os agentes e as skills que funcionam, dá nota de 1 a 5, comenta e instala os dos colegas. Publicar um agente leva as skills que ele usa; publicar uma skill leva a pasta dela inteira (o AgentOps recusa tokens e senhas e avisa sobre dados pessoais antes de enviar). Instalar copia os arquivos para uma pasta de agentes sua, sem commit, e avisa quando sai uma versão nova. A página de uma skill mostra os agentes que a usam. O hub é opcional e roda num servidor do próprio time: em Hub do time, clique em Conectar a um hub e informe o endereço e, se houver, o token (guardado cifrado neste computador). Quem ainda não tem um sobe com npm run hub, na pasta do código do AgentOps; o README explica como deixar num servidor.'],
  ['Como tiro do hub um agente ou uma skill que publiquei?', 'Em Hub do time, abra Meus no hub e use o menu (os três pontos) do card, ou abra a página do item e clique em Remover do hub no topo. Só quem publicou vê a opção. Saem do hub as versões, as notas, os comentários e a contagem de instalações; quem já instalou continua com os arquivos na pasta, e a sua cópia também fica.'],
  ['Como um agente usa sites como o Zendesk?', 'Abra a aba Navegador e entre no site com a sua conta: o login fica guardado neste computador, separado do seu navegador. No agente, ligue a seção Navegador (e, se quiser, liste os sites que ele pode abrir). Numa conversa com esse agente, ele abre, lê e consulta as páginas com a sua sessão, e o navegador aparece ao lado do chat para você acompanhar. O botão do globo no topo da conversa (ou Ctrl+Shift+B) abre o navegador a qualquer hora. Campos de senha são recusados; com a permissão Só leitura, o agente não clica nem digita.'],
  ['E o Claude in Chrome?', 'No agente, na seção Navegador, ligue Claude in Chrome (chrome: sim). O agente passa a usar a extensão Claude in Chrome no seu Chrome, com os logins de lá. Só funciona no motor Claude, e o Chrome precisa estar aberto com a extensão ligada. Com a permissão Só leitura, ele só lê: abre abas, navega e lê as páginas.'],
  ['Como monto o time que analisa chamados e abre o PR?', 'Na barra lateral de Agentes, clique em Montar o time de suporte. Escolha a pasta da equipe e um ponto de partida (em branco, um modelo pronto ou o perfil que a equipe já gravou na pasta), confira os endereços, a versão, o banco e as convenções de branch, commit e PR, e veja na última etapa o que vai ser criado. A base é a mesma para todas as equipes; o que é da sua fica na skill perfil-da-equipe, que vai junto no Enviar. Para ir do chamado ao PR, use o workflow chamado-ate-pr numa conversa do projeto do código, com o nível Comandos: o plano da correção, o push e o PR passam pela sua aprovação.'],
  ['Como ligo o verificador de SQL, a comparação de extrações, a validação de XML ou os requisitos?', 'No assistente Montar o time de suporte, passo Ferramentas: ligue as que a sua equipe usa. Cada uma vira uma skill na pasta, com os scripts ao lado, e entra só no agente que a usa (o analista ou o revisor de parecer). O passo mostra se o Python foi encontrado e o nível atual: os scripts rodam no nível Comandos, e você pode pedir aprovação antes de cada script Python. Quem atende vários produtos cadastra o Catálogo de produtos no mesmo passo.'],
  ['Onde ficam minhas conversas e contas?', 'As conversas ficam no banco local do AgentOps. As contas usam os logins oficiais do Claude Code e do Codex nesta máquina. Os agentes, skills e workflows ficam nas pastas escolhidas, e o Git dessas pastas é o que compartilha com a equipe.'],
] as const;

const Code = ({ children }: { children: ReactNode }) => <code className="rounded bg-surface-hover px-1 py-0.5 font-mono text-[12px] text-text">{children}</code>;
const Pre = ({ children }: { children: string }) => <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-canvas p-3 font-mono text-[12px] leading-5 text-text">{children}</pre>;
const Li = ({ t, children }: { t?: string; children: ReactNode }) => <li>{t && <span className="font-medium text-text">{t}: </span>}{children}</li>;
const list = 'mt-2 list-disc space-y-1 pl-5';

const CADASTRO = `{
  "ambientes": [{ "id": "SUL", "nome": "Loja Sul", "tipo": "Privada", "nomes": ["loja-sul"] }],
  "clientes": [{ "ambiente": "SUL", "tenant": "7", "nome": "Doceria Pão Ltda", "alias": "doceria" }]
}`;

/** Como a aba Ambientes monta clientes, servidores e versões (os nomes são exemplos). */
const environments: [string, ReactNode][] = [
  ['De onde vêm os dados', <>
    A aba Ambientes monta a lista a partir dos logs de erro do Kibana (ou do Elasticsearch) cadastrado em Logs. Ela não depende da coleta de erros:
    o botão de atualizar no topo faz uma leitura própria, só de contagens, das últimas 24 horas. Um servidor ou cliente que não registrou nenhum
    erro nesse período não aparece. Quem sumiu continua na lista por um tempo, marcado como sem atividade: servidores por 7 dias e clientes por 60 dias.
  </>],
  ['O que precisa estar configurado', <>
    Em Logs, Configurar Kibana, Campos:
    <ul className={list}>
      <Li t="Ambiente / cliente">o campo que diz em qual ambiente o erro aconteceu.</Li>
      <Li t="Servidor">o nome da máquina.</Li>
      <Li t="Versão">a versão da aplicação que gravou o log.</Li>
      <Li t="Tenant / empresa">o identificador do cliente dentro do ambiente.</Li>
      <Li t="Nome do cliente (opcional)">se o valor vier como "123 - Nome da empresa", o AgentOps separa o código do nome.</Li>
    </ul>
    <p className="mt-2">Se um campo ficar vazio, a coluna dele fica vazia. Descobrir pelos logs sugere os campos a partir de um log real.</p>
  </>],
  ['Tipos de servidor (opcional)', <>
    Em Configurar Kibana, escreva uma regra por linha, no formato <Code>TIPO = expressão regular</Code>, comparada com o nome do servidor:
    <Pre>{'ignorar = AUTH\nWEB = -WEB-\nSER = .'}</Pre>
    <ul className={list}>
      <Li>A primeira regra que combinar define o tipo.</Li>
      <Li><Code>ignorar</Code> tira o servidor da lista.</Li>
      <Li>A ordem importa: o primeiro tipo é o que define a versão do ambiente.</Li>
    </ul>
  </>],
  ['Como a versão do ambiente é escolhida', <ul className={list}>
    <Li>É a versão mais comum entre os servidores ativos do primeiro tipo das regras, separada por fonte de logs. Ativo é o servidor com log nas últimas 48 horas.</Li>
    <Li>Servidores de outros tipos que estão em outra versão aparecem logo abaixo, por exemplo "SER 5.4.1.2 · 1 servidor".</Li>
    <Li>"desde" é quando o AgentOps viu essa versão pela primeira vez naquele servidor. "antes de" quer dizer que ela já estava lá na primeira leitura.</Li>
    <Li>"Linha" agrupa as versões pelos três primeiros números: 5.4.0.12 entra na linha 5.4.0.</Li>
  </ul>],
  ['Situação', <ul className={list}>
    <Li t="Em dia">os servidores ativos do tipo principal estão na mesma versão.</Li>
    <Li t="Deploy dividido">há servidores do mesmo ambiente e tipo em versões diferentes. Pode ser um deploy feito pela metade.</Li>
    <Li t="Sem atividade recente">o ambiente não teve nenhum log nas últimas 48 horas.</Li>
    <Li t="Sem logs">o ambiente está no cadastro, mas nunca apareceu nos logs.</Li>
  </ul>],
  ['Cadastro de ambientes e clientes (opcional)', <>
    Sem cadastro, os clientes vêm só dos logs: o tenant e, se houver, o nome. Com o cadastro, dá para dar nome aos ambientes, agrupá-los por tipo e
    listar clientes que ainda não geraram log. O cadastro é um JSON importado pelo botão Cadastro. Ele fica só nesta máquina e pode ser trocado ou
    apagado a qualquer momento.
    <Pre>{CADASTRO}</Pre>
    <ul className={list}>
      <Li t="id">a sigla do ambiente.</Li>
      <Li t="nomes">como o ambiente aparece no campo Ambiente dos logs. O próprio id já conta como um nome.</Li>
      <Li t="tipo">agrupa a barra lateral. Sem tipo, o AgentOps separa em Produção e Homologação, pelo padrão de homologação da configuração.</Li>
      <Li t="clientes">ambiente (o id ou um dos nomes) e nome são obrigatórios; tenant e alias ajudam na busca.</Li>
    </ul>
  </>],
  ['Como ler a tela', <ul className={list}>
    <Li t="Clientes / Ambientes">alterna entre uma linha por cliente e uma linha por ambiente.</Li>
    <Li t="Barra lateral">clique num ambiente para ver o resumo dele e a tabela só com os clientes dele. Todos os clientes volta para a lista completa.</Li>
    <Li t="Ver erros do ambiente">abre os erros, os servidores e as versões vistos nos logs desse ambiente.</Li>
    <Li t="Nomes nos menus de ambiente">aparecem como "Nome do cliente - SIGLA - tenant N" quando o ambiente tem um único cliente no cadastro. Nos demais casos, "Nome do ambiente - SIGLA".</Li>
    <Li t="Busca">acha por nome, alias, tenant, ambiente ou servidor.</Li>
  </ul>],
];

export function HelpPage({ onBack }: { onBack: () => void }) {
  const tabClass = 'rounded-lg px-3 py-2 text-sm font-medium text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-text data-[state=active]:bg-surface-hover data-[state=active]:text-text';
  const panelClass = 'mt-4 rounded-md focus-visible:outline-2 focus-visible:outline-text';
  return (
    <>
      <ViewHeader><HeaderTab title="Ajuda" icon={<CircleHelp className="size-3.5 text-text-muted" />} /></ViewHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-7 sm:px-8">
        <div className="mx-auto max-w-3xl">
          <button type="button" onClick={onBack}
            className="mb-5 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-text-muted hover:bg-surface-hover hover:text-text">
            <ArrowLeft className="size-4" /> Voltar
          </button>
          <h1 className="text-2xl font-semibold tracking-tight text-text">Ajuda</h1>
          <p className="mb-5 mt-1 text-sm text-text-muted">AgentOps · versão {version}</p>
          <Tabs.Root defaultValue="guia">
            <Tabs.List aria-label="Seções da ajuda" className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl border border-border bg-surface p-1">
              <Tabs.Trigger value="guia" className={tabClass}>Como usar</Tabs.Trigger>
              <Tabs.Trigger value="faq" className={tabClass}>Dúvidas frequentes</Tabs.Trigger>
              <Tabs.Trigger value="ambientes" className={tabClass}>Ambientes e versões</Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value="guia" className={panelClass}>
              <Group>
                <ol className="divide-y divide-border px-4">
                  {steps.map(([title, text]) => (
                    <li key={title} className="py-3 text-sm">
                      <h3 className="font-medium text-text">{title}</h3>
                      <p className="mt-1 leading-relaxed text-text-secondary">{text}</p>
                    </li>
                  ))}
                </ol>
              </Group>
            </Tabs.Content>
            <Tabs.Content value="faq" className={panelClass}>
              <Group className="divide-y divide-border">
                {questions.map(([question, answer]) => (
                  <details key={question} className="group">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-text hover:bg-surface-hover focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-text">
                      {question}
                      <ChevronDown aria-hidden className="size-4 shrink-0 text-text-muted group-open:rotate-180" />
                    </summary>
                    <p className="px-4 pb-3 text-sm leading-relaxed text-text-secondary">{answer}</p>
                  </details>
                ))}
              </Group>
            </Tabs.Content>
            <Tabs.Content value="ambientes" className={panelClass}>
              <p className="mb-3 text-sm leading-relaxed text-text-secondary">Clientes, servidores e versões vistos nos logs de erro. Os nomes abaixo são exemplos.</p>
              <Group>
                <div className="divide-y divide-border px-4">
                  {environments.map(([title, body]) => (
                    <section key={title} className="py-3 text-sm">
                      <h3 className="font-medium text-text">{title}</h3>
                      <div className="mt-1 leading-relaxed text-text-secondary">{body}</div>
                    </section>
                  ))}
                </div>
              </Group>
            </Tabs.Content>
          </Tabs.Root>
        </div>
      </div>
    </>
  );
}
