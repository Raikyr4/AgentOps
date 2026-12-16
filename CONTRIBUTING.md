# Contribuindo com o AgentOps

Obrigado pelo interesse! Algumas combinações para a contribuição andar rápido.

## Antes de começar

- Leia o [CLAUDE.md](CLAUDE.md): ele tem o escopo, as decisões de arquitetura e o que fica de fora.
  Recursos fora do escopo (automações agendadas, conectores, servidor ou nuvem) não serão aceitos.
- Para mudanças grandes, abra uma issue antes para combinar a abordagem.

## Ambiente

```bash
npm install
npm run dev
```

Requer Node 22.18 ou mais novo e Git. Para usar o app de verdade, `claude` e/ou `codex` instalados e logados.

## Antes de abrir o PR

```bash
npm run typecheck
npm test
```

- Os testes rodam offline, com CLIs falsos em `test/fixtures`. Inclua testes para comportamento novo.
- Acrescente uma linha em **Não publicado** no [CHANGELOG.md](CHANGELOG.md) quando a mudança for visível para quem usa.
- Mantenha a interface do motor (`runTurn`, `EngineEvent`) estável.

## Código de terceiros

- Prefira escrever o código aqui mesmo. Biblioteca nova entra como dependência no `package.json`,
  só com licença que permita uso comercial (MIT, Apache-2.0, BSD, ISC…).

## Regras que não mudam

- Nunca extrair ou reutilizar o token OAuth das assinaturas para chamar as APIs diretamente.
  O AgentOps só usa os CLIs oficiais.
- Nada de contas, tokens ou dados pessoais em commits, fixtures ou exemplos.

## Licença

Ao contribuir, você concorda que sua contribuição é licenciada sob a [MIT License](LICENSE) do projeto.
