// Severidade dos erros. Os logs coletados já são só de erro, então a severidade é derivada:
// o nível do log (FATAL/CRITICAL sobem), o tipo da exceção e palavras da mensagem, por regras
// fixas e explicáveis. Uma assinatura nunca desce: vale a maior severidade já vista.

export type Severity = 'critica' | 'alta' | 'media' | 'baixa';

/** Da menos para a mais grave (a posição é o valor gravado no banco). */
export const SEVERIDADES: Severity[] = ['baixa', 'media', 'alta', 'critica'];

export const SEVERITY_LABEL: Record<Severity, string> = { critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' };

export const severityRank = (s: Severity) => SEVERIDADES.indexOf(s);
export const severityOf = (rank: number): Severity => SEVERIDADES[Math.max(0, Math.min(3, Math.round(Number(rank) || 0)))]!;
export const isSeverity = (s: unknown): s is Severity => typeof s === 'string' && (SEVERIDADES as string[]).includes(s);

const CRITICA_NIVEL = /^(FATAL|CRITICAL|CRIT|EMERG(ENCY)?|ALERT|PANIC)$/i;
const BAIXA_NIVEL = /^(WARN(ING)?|NOTICE|INFO)$/i;
const CRITICA_TIPO = /(OutOfMemory|StackOverflow|AccessViolation|ExecutionEngine|InsufficientExecutionStack|DataLoss|Corrupt|Fatal|SIGSEGV|Segmentation|panic)/i;
const ALTA_TIPO = /(Sql|Database|DbUpdate|DbException|Npgsql|Oracle|Mongo|Redis|Deadlock|Connection|Socket|Timeout|TimedOut|Http(Request)?Exception|WebException|Network|Unavailable|Broker|Rabbit|Kafka|IOException|NullReference|NullPointer|TypeError|ReferenceError|KeyError|AttributeError|IndexOutOfRange|ArrayIndexOutOfBounds|InvalidCast|ClassCast)/i;
const BAIXA_TIPO = /(Validation|Argument|Format|NotFound|BadRequest|Unauthorized|Forbidden|Authentication|Canceled|Cancelled|Business|Domain|Conflict|Duplicate|NotSupported|NotImplemented)/i;
const CRITICA_MSG = /(out of memory|sem mem[oó]ria|disk full|disco cheio|no space left|corrompid|corrupt|data loss|perda de dados)/i;
const ALTA_MSG = /(timeout|timed out|tempo limite|deadlock|connection (refused|reset|closed)|conex[aã]o (recusada|fechada|perdida)|service unavailable|indispon[ií]vel|\b50[234]\b)/i;

/** Severidade por regras: nível do log, tipo da exceção e mensagem (na ordem). */
export function classifySeverity(o: { nivel?: string; tipo?: string; mensagem?: string }): Severity {
  const nivel = (o.nivel ?? '').trim();
  const tipo = o.tipo ?? '';
  const msg = (o.mensagem ?? '').slice(0, 2000);
  if (CRITICA_NIVEL.test(nivel) || CRITICA_TIPO.test(tipo) || CRITICA_MSG.test(msg)) return 'critica';
  if (ALTA_TIPO.test(tipo) || ALTA_MSG.test(msg)) return 'alta';
  if (BAIXA_TIPO.test(tipo) || BAIXA_NIVEL.test(nivel)) return 'baixa';
  return 'media';
}
