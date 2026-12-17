// Pré-categorização dos erros coletados: em que parte do sistema o erro acontece (banco, rede,
// permissão, dados...). Por regras fixas e explicáveis, como a severidade: primeiro o tipo da exceção,
// depois a mensagem e, sem nada nelas, os métodos do stack. A categoria dá o ícone padrão do erro
// (a cor continua sendo a da severidade). Puro: vale para o processo principal, a interface e os testes.

import type { IconName } from './icons.ts';

export type Category =
  | 'banco' | 'rede' | 'tempo' | 'acesso' | 'nulo' | 'dados' | 'arquivo'
  | 'recurso' | 'config' | 'concorrencia' | 'codigo' | 'negocio' | 'alerta' | 'outros';

/** Na ordem das listas e do filtro. */
export const CATEGORIAS: Category[] = ['banco', 'rede', 'tempo', 'acesso', 'nulo', 'dados', 'arquivo', 'recurso', 'config', 'concorrencia', 'codigo', 'negocio', 'alerta', 'outros'];

export interface CategoryInfo {
  rotulo: string;
  /** Ícone padrão dos erros da categoria (`outros` usa o da severidade). */
  icone?: IconName;
  descricao: string;
}

export const CATEGORY_INFO: Record<Category, CategoryInfo> = {
  banco: { rotulo: 'Banco de dados', icone: 'database', descricao: 'Consultas, conexão, permissões e objetos do banco (SQL, ORM).' },
  rede: { rotulo: 'Rede e integrações', icone: 'network', descricao: 'Chamadas HTTP, serviços externos, conexão recusada, DNS e certificados.' },
  tempo: { rotulo: 'Tempo esgotado', icone: 'timer', descricao: 'Timeouts e operações canceladas por demora.' },
  acesso: { rotulo: 'Permissão e login', icone: 'lock', descricao: 'Autenticação, autorização, token e acesso negado.' },
  nulo: { rotulo: 'Valor nulo', icone: 'circle-slash', descricao: 'Referência nula ou valor obrigatório que veio vazio.' },
  dados: { rotulo: 'Dados inválidos', icone: 'file-json', descricao: 'Formato, conversão, validação e leitura de JSON ou XML.' },
  arquivo: { rotulo: 'Arquivos e disco', icone: 'file-warning', descricao: 'Arquivo ou pasta que não existe, em uso ou sem permissão.' },
  recurso: { rotulo: 'Memória e recursos', icone: 'memory-stick', descricao: 'Falta de memória, pilha estourada, disco cheio.' },
  config: { rotulo: 'Configuração', icone: 'settings', descricao: 'Configuração ausente, dependência ou assembly que não carrega.' },
  concorrencia: { rotulo: 'Estado e concorrência', icone: 'shuffle', descricao: 'Objeto em estado inválido, já descartado, travas e acesso simultâneo.' },
  codigo: { rotulo: 'Falha de código', icone: 'braces', descricao: 'Índice fora do limite, chave ausente, chamada dinâmica, recurso não implementado.' },
  negocio: { rotulo: 'Regra de negócio', icone: 'clipboard-x', descricao: 'Erros esperados da aplicação: não encontrado, duplicado, não permitido.' },
  alerta: { rotulo: 'Alerta da aplicação', icone: 'megaphone', descricao: 'Mensagem marcada pela própria aplicação ([ALERTA], [DIAG], [WARN]), sem exceção.' },
  outros: { rotulo: 'Sem categoria', descricao: 'Nenhuma regra reconheceu o erro: o ícone segue a severidade.' },
};

/**
 * Versão das regras abaixo. Ao mudar qualquer regra, suba o número: o banco de logs reclassifica
 * as assinaturas gravadas na próxima abertura.
 */
export const CATEGORY_RULES_VERSION = 1;

export const isCategory = (c: unknown): c is Category => typeof c === 'string' && (CATEGORIAS as string[]).includes(c);
export const categoryOf = (c: unknown): Category => (isCategory(c) ? c : 'outros');

type Regra = [Category, RegExp];

// Pelo nome da exceção raiz, diferenciando maiúsculas (os nomes vêm em PascalCase: assim "EncontradoException"
// não vira "ADOException" nem "Redistribuir" vira "Redis"). A ordem importa: a primeira que casa vence.
const POR_TIPO: Regra[] = [
  ['recurso', /(OutOfMemory|StackOverflow|InsufficientExecutionStack|InsufficientMemory|MemoryError|RecursionError)/],
  ['banco', /(Sql|SQL|Database|DbUpdate|DbException|Npgsql|Oracle|MySql|MySQL|Mongo|Redis(?![a-z])|Hibernate|GenericADO|EntityFramework|Dapper|JDBC|Jdbc|Sqlite|StaleObjectState|TransactionException|Deadlock)/],
  ['tempo', /(Timeout|TimeOut|TimedOut|TaskCanceled|OperationCanceled)/],
  ['rede', /(Http|HTTP|WebException|Socket|Network|Grpc|RpcException|CommunicationObject|CommunicationException|FaultException|EndpointNotFound|ServiceModel|Dns|Ssl|SSL|Tls|TLS|Certificate|Broker|Rabbit|Kafka|Amqp|AMQP|Unavailable|Remote|Endpoint|Proxy|FetchError|Axios|Connect(ion)?(Exception|Error|Refused|Reset))/],
  ['acesso', /(Unauthori[sz]ed|Forbidden|Security|Authentication|Authorization|Permission|AccessDenied|Credential|Jwt|JWT|Login|SAML|Saml|OAuth|OpenId|Sso)/],
  ['nulo', /(NullReference|NullPointer|ArgumentNull|NoneType)/],
  ['codigo', /(RuntimeBinder|NotImplemented|NotSupported|IndexOutOfRange|ArrayIndexOutOfBounds|ArgumentOutOfRange|KeyNotFound|KeyError|ReferenceError|SyntaxError|DivideByZero|Arithmetic|Assertion|UnsupportedOperation|IndexError|NameError)/],
  ['arquivo', /(IOException|FileNotFound|DirectoryNotFound|PathTooLong|DriveNotFound|EndOfStream|NoSuchFile|FileSystem)/],
  ['config', /(Configuration|ConfigError|ConfigException|TypeLoad|FileLoad|MissingMethod|MissingField|MissingMember|DllNotFound|BadImageFormat|ModuleNotFound|ImportError|ClassNotFound|NoClassDefFound|NoSuchMethod|TypeInitialization|Composition|Activation|InvalidProgram)/],
  ['dados', /(Argument|Format|InvalidCast|ClassCast|Validation|Validacao|Json|JSON|Xml|XML|Serializ|Parse|Parsing|ValueError|Overflow|Encoding|Decoder|Mapping|Conversion|InvalidData|UnprocessableEntity|BadRequest)/],
  ['concorrencia', /(Concurrency|LockRecursion|LockTimeout|Synchroniz|Semaphore|ThreadAbort|ThreadInterrupted|ThreadState|ObjectDisposed|Disposed)/],
  ['negocio', /(Business|Domain|Negocio|Negócio|Regra|Conflict|Duplicate|AlreadyExists|NotFound|NaoEncontrad|NãoEncontrad)/],
];

// Tipos genéricos demais para decidir sozinhos ("operação inválida" pode ser nulo, banco, estado...):
// só valem quando a mensagem não reconhece nada.
const POR_TIPO_FRACO: Regra[] = [
  ['concorrencia', /(InvalidOperation|IllegalState)/],
];

// Pela mensagem (tipo genérico ou ausente). Também na ordem.
const POR_MENSAGEM: Regra[] = [
  ['alerta', /^\s*(\w+\s*[-:]?\s*)?\[[^\]]*\b(alerta?|alert|diag\w*|warn(ing)?|aviso|monitor)\b[^\]]*\]/i],
  ['recurso', /(out of memory|sem mem[oó]ria|insufficient memory|stack overflow|heap|no space left|disco cheio|disk full|too many open files|reached its storage limit|storage limit|limite de armazenamento|quota exceeded|cota excedida)/i],
  ['banco', /(\bsql|invalid (object|column) name|incorrect syntax near|sintaxe incorreta|to data type \w+|filter-def|nome de (objeto|coluna) inv[aá]lido|permission was denied on the object|could not execute (query|batch|command|native)|datareader|deadlock|foreign key|primary key|duplicate key|chave duplicada|unique constraint|constraint failed|ORA-\d{4,5}|login failed for user|database|banco de dados|n?hibernate|entity framework|transaction (was )?(deadlocked|aborted|rolled back))/i],
  ['acesso', /(unauthori[sz]ed|forbidden|access (is )?denied|acesso negado|permission denied|permiss[aã]o negada|not authori[sz]ed|n[aã]o autorizad|\b40[13]\b|invalid token|token (inv[aá]lido|expirado|expired)|jwt|credenciais|credentials|usu[aá]rio ou senha|senha (inv[aá]lida|incorreta)|login\w*incorret|senha\w*incorret|\bsso\b|\bsaml)/i],
  ['tempo', /(timeout|timed out|tempo limite|tempo esgotado|time-?out expired|a task was canceled|operation was canceled|opera[cç][aã]o (foi )?cancelada)/i],
  ['rede', /(\bhttps?\b|servicemodel|faultexception|connection (refused|reset|closed|aborted)|conex[aã]o (recusada|fechada|perdida|encerrada)|ECONN[A-Z]+|ENOTFOUND|EAI_AGAIN|\bsocket\b|no such host|host (desconhecido|unknown)|name (or service )?not known|service unavailable|servi[cç]o indispon[ií]vel|bad gateway|\b50[234]\b|\bssl\b|\btls\b|certificate|certificado|\bdns\b)/i],
  ['nulo', /(object reference not set|nullable object must have a value|objeto nulo deve ter um valor|refer[eê]ncia de objeto n[aã]o definida|null reference|nullpointer|cannot read propert(y|ies) of (undefined|null)|undefined is not an object|'NoneType'|value cannot be null|o valor n[aã]o pode ser nulo|cannot be null|must not be null|n[aã]o pode ser nul)/i],
  ['arquivo', /(no such file|file not found|could not find file|arquivo n[aã]o encontrado|could not find (a part of )?the path|n[aã]o foi poss[ií]vel localizar (o arquivo|uma parte do caminho)|ENOENT|EACCES|EPERM|being used by another process|sendo usado por outro processo)/i],
  ['config', /(could not load (file or )?assembly|n[aã]o foi poss[ií]vel carregar o arquivo ou assembly|configuration|configura[cç][aã]o|appsettings|app\.config|web\.config|connection ?string|environment variable|vari[aá]vel de ambiente|not configured|n[aã]o configurad)/i],
  ['codigo', /(index was outside the bounds|[ií]ndice (estava )?fora dos limites|key was not present|chave fornecida n[aã]o estava presente|not implemented|n[aã]o implementad|is not supported|n[aã]o (h[aá] )?suporte|division by zero|divis[aã]o por zero|is not a function|is not defined|has no attribute|unexpected token|callsite|runtime ?binder)/i],
  ['dados', /(input string was not in a correct format|cadeia de caracteres de entrada|not in a correct format|formato (inv[aá]lido|incorreto)|invalid (cast|value|date|json|xml|input|argument|format)|could not (parse|convert|deserializ)|n[aã]o foi poss[ií]vel converter|deserializ|serializ|out of range|fora do intervalo|validation failed|falha (na|de) valida[cç][aã]o|campo obrigat[oó]rio|is required|\binv[aá]lid[oa]s?\b)/i],
  ['concorrencia', /(collection was modified|cole[cç][aã]o foi modificada|operation is not valid due to the current state|opera[cç][aã]o n[aã]o [eé] v[aá]lida devido ao estado|disposed object|objeto descartado|already in use|concurrency|concorr[eê]ncia|\block(ed)?\b)/i],
  ['negocio', /(regra de neg[oó]cio|business rule|n[aã]o encontrad[oa]|not found|j[aá] existe|already exists|duplicad[oa]|conflito|\bconflict\b|n[aã]o permitid[oa]|not allowed)/i],
];

// Pelos métodos do stack, quando o tipo e a mensagem não disseram nada.
const POR_FRAMES: Regra[] = [
  ['banco', /(Repositor(y|io)|N?Hibernate|EntityFramework|DbContext|Dapper|SqlClient|Npgsql|\.Data\.|Oracle\.|MySql)/i],
  ['rede', /(HttpClient|RestSharp|Refit|WebClient|Grpc|\.Net\.Http|axios|fetch)/i],
  ['arquivo', /(System\.IO\.|FileStream|\.File\.|\bfs\.)/i],
];

/** Categoria por regras: tipo da exceção raiz, mensagem, tipos genéricos e métodos do stack (na ordem). */
export function classifyCategory(o: { tipo?: string; mensagem?: string; frames?: string }): Category {
  const tipo = o.tipo ?? '';
  for (const [c, re] of POR_TIPO) if (re.test(tipo)) return c;
  const msg = (o.mensagem ?? '').slice(0, 2000);
  for (const [c, re] of POR_MENSAGEM) if (re.test(msg)) return c;
  for (const [c, re] of POR_TIPO_FRACO) if (re.test(tipo)) return c;
  const frames = (o.frames ?? '').slice(0, 4000);
  for (const [c, re] of POR_FRAMES) if (re.test(frames)) return c;
  return 'outros';
}
