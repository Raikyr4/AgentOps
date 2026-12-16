import { useState } from 'react';
import { Bot, FileCode2, FileText, FolderOpen, Package, Sparkles, Trash2 } from 'lucide-react';
import type { Config, Skill } from '../../../shared/api';
import { errMsg } from '@/lib/utils';
import { SKILL_SKELETON } from '../../../shared/template';
import { Field, Input, Textarea } from './ui/input';
import { Group, Row, Section } from './ui/settings';
import { FormShell } from './FormShell';
import { FolderSelect } from './FolderSelect';
import { defaultFolder, displayPath, useFolders } from '@/lib/folders';

/** Tela da skill: nome, descrição (quando usar) e o conteúdo do SKILL.md; mostra quem usa e os arquivos de apoio. */
export function SkillForm({ skill, config, pastaInicial, onSaved, onDeleted }: {
  skill?: Skill;
  config: Config | null;
  pastaInicial?: string;
  onSaved: (arquivo: string) => void;
  onDeleted: () => void;
}) {
  const { folders, projects } = useFolders();
  const [pasta, setPasta] = useState(() => skill?.origem ?? defaultFolder(folders, projects, pastaInicial));
  const [nome, setNome] = useState(skill?.nome ?? '');
  const [descricao, setDescricao] = useState(skill?.descricao ?? '');
  // Skill nova começa com o esqueleto (quando usar, procedimento, regras, resultado) para a pessoa preencher.
  const [conteudo, setConteudo] = useState(skill?.conteudo ?? SKILL_SKELETON);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = !skill || nome !== skill.nome || descricao !== (skill.descricao ?? '') || conteudo !== skill.conteudo;
  const usedBy = config?.agents.filter((a) => skill && a.skills.includes(skill.nome)).map((a) => a.titulo ?? a.nome) ?? [];

  const save = async () => {
    if (!pasta) return setError('Escolha a pasta onde a skill vai ficar.');
    setSaving(true);
    setError(undefined);
    try {
      const arquivo = await window.agentops.saveSkill(pasta, { nome: nome.trim(), descricao: descricao.trim() || undefined, conteudo }, skill?.arquivo);
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
      onSaved(arquivo);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!skill) return;
    const dir = (skill.local ?? skill.arquivo).replace(/\/SKILL\.md$/, '');
    const apoio = skill.apoio?.length ? ` e ${skill.apoio.length} arquivo(s) de apoio` : '';
    const aviso = usedBy.length ? `\n\nOs agentes ${usedBy.join(', ')} usam esta skill.` : '';
    if (!confirm(`Apagar a skill "${skill.nome}"? Some a pasta ${dir} (SKILL.md${apoio}).${aviso}`)) return;
    try {
      await window.agentops.deleteSkill(skill.arquivo);
      onDeleted();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const local = displayPath(folders, projects, pasta, skill?.local ?? `skills/${nome.trim() || '<nome>'}/SKILL.md`);

  return (
    <FormShell
      icon={<Sparkles className="size-4 text-text-muted" />}
      title={skill ? skill.nome : 'Nova skill'}
      sub={local}
      error={error}
      dirty={dirty}
      saving={saving}
      saved={saved}
      canSave={!!nome.trim() && !!conteudo.trim() && !!pasta}
      onSave={save}
      wide
      extra={skill && (
        <>
          <button onClick={() => void window.agentops.openPath(skill.pasta)} title="Abrir pasta da skill"
            className="flex size-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text">
            <FolderOpen className="size-4" />
          </button>
          <button onClick={remove} title="Apagar skill" className="flex size-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-danger-text">
            <Trash2 className="size-4" />
          </button>
        </>
      )}
    >
      <FolderSelect what="a skill" value={pasta} onChange={setPasta} fixed={!!skill} onError={setError} />

      <Field label="Nome" hint={skill ? 'Renomear muda a pasta da skill; os agentes que usam o nome antigo precisam ser ajustados.' : 'Minúsculas, números e hífen. Vira o nome da pasta.'}>
        <Input value={nome} autoFocus={!skill} placeholder="back-implementar" onChange={(e) => setNome(e.target.value.toLowerCase().replace(/\s+/g, '-'))} />
      </Field>

      <Field label="Descrição" hint="Quando usar: o agente decide pela descrição se a skill vale para o pedido.">
        <Textarea
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          placeholder="Fluxo para implementar algo novo... Use quando o dev disser ..."
          className="min-h-[72px] resize-y text-[13px] leading-[19px]"
        />
      </Field>

      <Section title="Conteúdo">
        <Textarea
          value={conteudo}
          onChange={(e) => setConteudo(e.target.value)}
          placeholder={'## Procedimento\n\n1. Leia a tarefa...\n2. ...'}
          className="min-h-[420px] resize-y font-mono text-[12.5px] leading-[19px]"
          spellCheck={false}
        />
      </Section>

      {skill && (
        <Section title="Uso">
          <Group>
            <Row icon={<Bot />} label="Agentes" value={usedBy.length ? usedBy.join(', ') : 'Nenhum'} chevron={false} />
            {skill.plugin && <Row icon={<Package />} label="Plugin" value={skill.plugin} chevron={false} />}
            <Row icon={<FileText />} label="Arquivo" value={<span className="font-mono text-xs" title={skill.arquivo}>{local}</span>} chevron={false} />
          </Group>
        </Section>
      )}

      {skill?.apoio && skill.apoio.length > 0 && (
        <Section title="Arquivos de apoio" action={<span className="text-xs text-text-dim">{skill.apoio.length}</span>}>
          <Group>
            {skill.apoio.map((f) => (
              <Row key={f} icon={<FileCode2 />} label={<span className="font-mono text-xs">{f}</span>} chevron={false} />
            ))}
          </Group>
        </Section>
      )}
    </FormShell>
  );
}
