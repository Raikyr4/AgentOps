export const DEFAULT_APPROVAL_COMMANDS = ['git push', 'gh pr create', 'az repos pr create'] as const;

export function parseApprovalCommands(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 30) {
    throw new Error('Informe entre 1 e 30 prefixos de comando.');
  }
  return [...new Set(value.map((line) => {
    if (typeof line !== 'string' || !/^[\w.-]+(?: +[\w.-]+)*$/.test(line.trim()) || line.length > 120) {
      throw new Error('Use um prefixo literal por linha, como git push.');
    }
    return line.trim().replace(/ +/g, ' ');
  }))];
}

function variants(executable: string): string[] {
  return /\.(?:exe|cmd|bat)$/i.test(executable)
    ? [executable]
    : [executable, `${executable}.exe`, `${executable}.cmd`, `${executable}.bat`];
}

export function claudeApprovalSettings(commands: readonly string[], allowApproval: boolean): string {
  const rules = commands.flatMap((prefix) => {
    const [program, ...args] = prefix.split(' ');
    return variants(program!).flatMap((name) => {
      const command = [name, ...args].join(' ');
      return ['Bash', 'PowerShell'].flatMap((tool) => [`${tool}(${command})`, `${tool}(${command} *)`]);
    });
  });
  return JSON.stringify({ permissions: { [allowApproval ? 'ask' : 'deny']: rules } });
}

export function codexApprovalRules(commands: readonly string[]): string {
  return commands.map((prefix) => {
    const [program, ...args] = prefix.split(' ');
    return `prefix_rule(pattern=${JSON.stringify([variants(program!), ...args])}, decision="prompt")`;
  }).join('\n') + '\n';
}

/** Confere os pedidos recebidos. O CLI decide quando deve interromper a execução. */
export function matchesApprovalCommand(command: string, prefixes: readonly string[]): boolean {
  if (/[;&|\r\n<>`$()]/.test(command)) return false;
  const shell = /^(?:"[^"]*[\\/])?(?:(?:[^\s"']*[\\/])?)(?:bash|sh|pwsh|powershell)(?:\.exe)?"?(?:[ \t]+-[\w]+)*?[ \t]+-(?:command|lc|c)[ \t]+/i;
  const wrapper = shell.exec(command.trim());
  const body = wrapper ? command.trim().slice(wrapper[0].length).replace(/^(["'])([\s\S]*)\1$/, '$2') : command.trim();
  return prefixes.some((prefix) => {
    const escape = (word: string) => word.replace(/\./g, '\\.');
    const [program, ...args] = prefix.split(' ');
    const executable = variants(program!).map(escape).join('|');
    const tokens = args.map((arg) => `[ \t]+["']?${escape(arg)}["']?`).join('');
    const path = '(?:[^\\s"\']*[\\\\/]|"[^"]*[\\\\/]|\'[^\']*[\\\\/]|["\'])?';
    return new RegExp('^' + path + '(?:' + executable + ')["\']?' + tokens + '(?=$|[ \\t])', 'i').test(body);
  });
}
