import { createContext, memo, useContext, useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { looksLikePath } from '../../../shared/attachments';
import { errMsg } from '@/lib/utils';

/** A conversa em que o texto aparece: com ela, caminhos de arquivo na resposta viram links que abrem. */
export const ChatLinks = createContext<string | null>(null);

const WEB = /^(https?:|mailto:)/i;
// Caminhos que já existem (para não perguntar de novo a cada renderização).
const found = new Map<string, string>();

/** Link ou caminho de arquivo que o agente devolveu: abre pelo sistema. */
export function OpenLink({ alvo, children, className, title }: { alvo: string; children: ReactNode; className?: string; title?: string }) {
  const chatId = useContext(ChatLinks);
  const [erro, setErro] = useState<string>();
  const open = () => {
    if (!chatId) return;
    setErro(undefined);
    window.agentops.openTarget(chatId, alvo).catch((err) => {
      setErro(errMsg(err));
      setTimeout(() => setErro(undefined), 4000);
    });
  };
  return (
    <>
      <a href="#" className={className} title={erro ?? title ?? alvo} onClick={(e) => { e.preventDefault(); open(); }}>{children}</a>
      {erro && <span className="ml-1 text-xs text-danger-text">{erro}</span>}
    </>
  );
}

/** Código inline que é o caminho de um arquivo que existe: clicável. */
function InlineCode({ children }: { children: ReactNode }) {
  const chatId = useContext(ChatLinks);
  const text = typeof children === 'string' ? children : Array.isArray(children) && children.length === 1 && typeof children[0] === 'string' ? children[0] : '';
  const key = `${chatId}\n${text}`;
  const [ok, setOk] = useState(() => found.has(key));
  useEffect(() => {
    if (!chatId || !text || !looksLikePath(text)) return;
    if (found.has(key)) { setOk(true); return; }
    let active = true;
    void window.agentops.resolveTarget(chatId, text).then((abs) => {
      if (abs) found.set(key, abs);
      if (active) setOk(!!abs);
    }).catch(() => {});
    return () => { active = false; };
  }, [chatId, text, key]);
  if (!ok) return <code>{children}</code>;
  return <OpenLink alvo={text} className="md-path"><code>{children}</code></OpenLink>;
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        // O padrão apaga tudo que não é http/mailto (inclusive C:\pasta\arquivo): a decisão fica no OpenLink.
        urlTransform={(url) => url}
        components={{
          a: ({ href, children }) => !href || WEB.test(href)
            ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
            : <OpenLink alvo={href}>{children}</OpenLink>,
          code: ({ className, children }) => className ? <code className={className}>{children}</code> : <InlineCode>{children}</InlineCode>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
