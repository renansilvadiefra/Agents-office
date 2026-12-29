import { FreefallCommand, FreefallCommandVerb } from '../../shared/types';

function unquote(val: string): string {
  const t = val.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'");
  }
  return t;
}

export function parseFreefallCommandLine(line: string): FreefallCommand | null {
  const raw = line.trim();
  if (!raw || raw.startsWith('#') || raw.startsWith('//')) {
    return null;
  }

  const firstSpace = raw.indexOf(' ');
  const verbRaw = (firstSpace === -1 ? raw : raw.slice(0, firstSpace)).toLowerCase();
  const rest = firstSpace === -1 ? '' : raw.slice(firstSpace + 1).trim();

  const validVerbs = new Set<FreefallCommandVerb>([
    'click',
    'double_click',
    'right_click',
    'move',
    'drag',
    'scroll',
    'type',
    'press',
    'open',
    'focus',
    'wait',
    'point'
  ]);

  if (!validVerbs.has(verbRaw as FreefallCommandVerb)) {
    return null;
  }
  const verb = verbRaw as FreefallCommandVerb;

  if (
    verb === 'click' ||
    verb === 'double_click' ||
    verb === 'right_click' ||
    verb === 'move' ||
    verb === 'point'
  ) {
    const coordMatch = rest.match(/^(-?\d+)\s+(-?\d+)(?:\s+(.*))?$/);
    if (coordMatch) {
      return {
        raw,
        verb,
        x: Number(coordMatch[1]),
        y: Number(coordMatch[2]),
        label: coordMatch[3] ? unquote(coordMatch[3]) : undefined
      };
    }
    if (verb === 'move' || verb === 'point') {
      return null;
    }
    return {
      raw,
      verb,
      label: rest ? unquote(rest) : undefined
    };
  }

  if (verb === 'drag') {
    const dragMatch = rest.match(/^(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)(?:\s+(.*))?$/);
    if (!dragMatch) return null;
    return {
      raw,
      verb: 'drag',
      x: Number(dragMatch[1]),
      y: Number(dragMatch[2]),
      x2: Number(dragMatch[3]),
      y2: Number(dragMatch[4]),
      label: dragMatch[5] ? unquote(dragMatch[5]) : undefined
    };
  }

  if (verb === 'scroll') {
    const scMatch = rest.match(/^(up|down|left|right)(?:\s+(\d+))?$/i);
    const direction = (scMatch?.[1]?.toLowerCase() as 'up' | 'down' | 'left' | 'right') || 'down';
    const amount = scMatch?.[2] ? Math.min(30, Math.max(1, Number(scMatch[2]))) : 5;
    return {
      raw,
      verb: 'scroll',
      direction,
      amount
    };
  }

  if (verb === 'wait') {
    const ms = Number(rest) || 250;
    return {
      raw,
      verb: 'wait',
      amount: Math.min(5000, Math.max(50, ms))
    };
  }

  if (verb === 'type' || verb === 'press' || verb === 'open' || verb === 'focus') {
    if (!rest) return null;
    return {
      raw,
      verb,
      text: unquote(rest)
    };
  }

  return null;
}

export function parseFreefallScript(scriptText: string): FreefallCommand[] {
  return scriptText
    .split(/\r?\n/)
    .map((line) => parseFreefallCommandLine(line))
    .filter((cmd): cmd is FreefallCommand => cmd !== null);
}

export function formatFreefallCommand(cmd: FreefallCommand): string {
  switch (cmd.verb) {
    case 'click':
    case 'double_click':
    case 'right_click':
    case 'move':
    case 'point': {
      const coords =
        typeof cmd.x === 'number' && typeof cmd.y === 'number' ? ` ${cmd.x} ${cmd.y}` : '';
      const lbl = cmd.label ? ` "${cmd.label.replace(/"/g, '\\"')}"` : '';
      return `${cmd.verb}${coords}${lbl}`;
    }
    case 'drag':
      return `drag ${cmd.x ?? 0} ${cmd.y ?? 0} ${cmd.x2 ?? 0} ${cmd.y2 ?? 0}${
        cmd.label ? ` "${cmd.label}"` : ''
      }`;
    case 'scroll':
      return `scroll ${cmd.direction ?? 'down'} ${cmd.amount ?? 5}`;
    case 'wait':
      return `wait ${cmd.amount ?? 250}`;
    case 'type':
    case 'press':
    case 'open':
    case 'focus':
      return `${cmd.verb} "${(cmd.text ?? '').replace(/"/g, '\\"')}"`;
  }
}

export interface InstantCommandMatch {
  commands: FreefallCommand[];
  description: string;
}

const SAFE_APP_ALIASES: Record<string, string> = {
  'bloco de notas': 'notepad',
  notepad: 'notepad',
  calculadora: 'calc',
  calc: 'calc',
  paint: 'mspaint',
  explorador: 'explorer',
  'explorador de arquivos': 'explorer',
  downloads: 'downloads',
  documentos: 'documentos',
  documents: 'documents',
  desktop: 'desktop',
  'area de trabalho': 'area de trabalho',
  'área de trabalho': 'area de trabalho'
};

/**
 * Freefall Zero-Model Instant Commands (~1ms, $0 / 0 tokens).
 * Matches PT-BR and EN screen commands locally before any LLM call,
 * including named UIAutomation button/tab clicks ("clica em Nova guia", "clicar em Voltar").
 */
export function matchInstantCommand(
  utterance: string,
  lastInstantCommands: FreefallCommand[] = []
): InstantCommandMatch | null {
  const cleaned = utterance.trim().replace(/^(?:por favor[,\s]+|please\s+|diefra(?:bot)?[,\s]+)+/i, '').replace(/[.!]+$/, '').trim();
  const lower = cleaned.toLowerCase();

  // 0. Raw Freefall 1-line command typed directly
  const direct = parseFreefallCommandLine(cleaned);
  if (direct) {
    return {
      commands: [direct],
      description: `Comando Freefall direto: ${formatFreefallCommand(direct)}`
    };
  }

  // 1. Repeat ("de novo", "repetir", "mais um pouco", "outra vez", "again")
  if (
    /^(de novo|repetir|repita|mais um pouco|mais uma vez|outra vez|again|more)$/i.test(lower) &&
    lastInstantCommands.length > 0
  ) {
    return {
      commands: lastInstantCommands.map((c) => ({ ...c })),
      description: 'Repetindo último comando instantâneo (0 tokens)'
    };
  }

  // 2. Scroll commands (PT-BR & EN)
  if (
    /\b(rolar?(?:\s+a)?(?:\s+tela)?(?:\s+para|\s+pra)?\s+baixo|rola(?:\s+a)?\s+tela|descer?(?:\s+a)?(?:\s+tela|\s+p[áa]gina)?|scroll\s+down|page\s+down)\b/i.test(
      lower
    ) ||
    /^(rolar?\s+tela|rola\s+pra\s+baixo|desce)$/i.test(lower)
  ) {
    const big = /\b(muito|bastante|tudo|p[áa]gina|fim)\b/i.test(lower) ? 10 : 5;
    const cmd: FreefallCommand = {
      raw: `scroll down ${big}`,
      verb: 'scroll',
      direction: 'down',
      amount: big
    };
    return { commands: [cmd], description: `Rolar janela alvo para baixo (${big} passos)` };
  }

  if (
    /\b(rolar?(?:\s+a)?(?:\s+tela)?(?:\s+para|\s+pra)?\s+cima|subir?(?:\s+a)?(?:\s+tela|\s+p[áa]gina)?|scroll\s+up|page\s+up|topo\s+da\s+tela|topo\s+da\s+p[áa]gina)\b/i.test(
      lower
    ) ||
    /^(sobe|subir)$/i.test(lower)
  ) {
    const big = /\b(muito|bastante|topo|p[áa]gina)\b/i.test(lower) ? 10 : 5;
    const cmd: FreefallCommand = {
      raw: `scroll up ${big}`,
      verb: 'scroll',
      direction: 'up',
      amount: big
    };
    return { commands: [cmd], description: `Rolar janela alvo para cima (${big} passos)` };
  }

  // 3. Browser / Window Tab, Find, Undo & Zoom shortcuts
  if (/^(pr[óo]xima\s+(?:aba|guia)|mudar\s+de\s+(?:aba|guia)|avan[çc]ar\s+(?:aba|guia)|next\s+tab)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "ctrl+tab"', verb: 'press', text: 'ctrl+tab' }],
      description: 'Alternar para a próxima aba (Ctrl+Tab)'
    };
  }

  if (/^((?:aba|guia)\s+anterior|voltar\s+(?:aba|guia)|previous\s+tab|prev\s+tab)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "ctrl+shift+tab"', verb: 'press', text: 'ctrl+shift+tab' }],
      description: 'Voltar para a aba anterior (Ctrl+Shift+Tab)'
    };
  }

  if (/^(nova\s+(?:aba|guia)|abrir\s+nova\s+(?:aba|guia)|new\s+tab)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "ctrl+t"', verb: 'press', text: 'ctrl+t' }],
      description: 'Abrir nova aba (Ctrl+T)'
    };
  }

  if (/^(fechar\s+(?:aba|guia)|close\s+tab)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "ctrl+w"', verb: 'press', text: 'ctrl+w' }],
      description: 'Fechar aba atual (Ctrl+W)'
    };
  }

  if (/^(aumentar\s+zoom|dar\s+zoom|aproximar\s+tela|zoom\s+in)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "ctrl+plus"', verb: 'press', text: 'ctrl+plus' }],
      description: 'Aumentar zoom na janela ativa (Ctrl++)'
    };
  }

  if (/^(diminuir\s+zoom|tirar\s+zoom|afastar\s+tela|zoom\s+out)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "ctrl+minus"', verb: 'press', text: 'ctrl+minus' }],
      description: 'Diminuir zoom na janela ativa (Ctrl+-)'
    };
  }

  if (/^(voltar\s+p[áa]gina|go\s+back)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "alt+left"', verb: 'press', text: 'alt+left' }],
      description: 'Voltar página no navegador (Alt+Esquerda)'
    };
  }

  if (/^(avan[çc]ar\s+p[áa]gina|go\s+forward)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "alt+right"', verb: 'press', text: 'alt+right' }],
      description: 'Avançar página no navegador (Alt+Direita)'
    };
  }

  if (/^(atualizar\s+p[áa]gina|recarregar\s+p[áa]gina|atualizar\s+tela|reload\s+page|reload)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "f5"', verb: 'press', text: 'f5' }],
      description: 'Recarregar página (F5)'
    };
  }

  if (/^(buscar\s+na\s+p[áa]gina|localizar\s+na\s+(?:p[áa]gina|tela)|abrir\s+busca|find)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "ctrl+f"', verb: 'press', text: 'ctrl+f' }],
      description: 'Abrir busca na janela ativa (Ctrl+F)'
    };
  }

  if (/^(desfazer|undo)$/i.test(lower)) {
    return {
      commands: [{ raw: 'press "ctrl+z"', verb: 'press', text: 'ctrl+z' }],
      description: 'Desfazer última edição (Ctrl+Z)'
    };
  }

  // 4. Coordinate click / move
  const coordClick = cleaned.match(
    /^(?:clicar?|clica|clique|click)\s+(?:em\s+|na\s+posi[çc][ãa]o\s+)?(-?\d{1,5})\s*[,x\s]\s*(-?\d{1,5})$/i
  );
  if (coordClick) {
    const x = Number(coordClick[1]);
    const y = Number(coordClick[2]);
    return {
      commands: [{ raw: `click ${x} ${y}`, verb: 'click', x, y, label: `(${x}, ${y})` }],
      description: `Clicar na coordenada (${x}, ${y})`
    };
  }

  const coordMove = cleaned.match(
    /^(?:mover?\s+(?:o\s+)?mouse\s+(?:para\s+)?|apontar?\s+(?:para\s+)?)(-?\d{1,5})\s*[,x\s]\s*(-?\d{1,5})$/i
  );
  if (coordMove) {
    const x = Number(coordMove[1]);
    const y = Number(coordMove[2]);
    return {
      commands: [{ raw: `move ${x} ${y}`, verb: 'move', x, y, label: `Cursor (${x}, ${y})` }],
      description: `Mover cursor para (${x}, ${y})`
    };
  }

  if (/^(clicar?(?:\s+aqui)?|clique\s+aqui|clica\s+aqui|click(?:\s+here)?)$/i.test(lower)) {
    return {
      commands: [{ raw: 'click', verb: 'click', label: 'Janela alvo' }],
      description: 'Clicar na posição alvo'
    };
  }

  if (/^(duplo\s+clique(?:\s+aqui)?|double\s+click(?:\s+here)?)$/i.test(lower)) {
    return {
      commands: [{ raw: 'double_click', verb: 'double_click', label: 'Duplo clique' }],
      description: 'Duplo clique na posição alvo'
    };
  }

  if (/^(bot[ãa]o\s+direito(?:\s+aqui)?|clique\s+direito|right\s+click(?:\s+here)?)$/i.test(lower)) {
    return {
      commands: [{ raw: 'right_click', verb: 'right_click', label: 'Clique direito' }],
      description: 'Clique com botão direito'
    };
  }

  // 5. Named UIAutomation Button / Tab / Link Click ("clica em Nova guia", "clicar no botão Voltar")
  // Excludes ambiguous multi-step tasks or Admin/Delete phrases that need full context
  const namedClick = cleaned.match(
    /^(?:clicar?|clica|clique|click(?:\s+on)?)\s+(?:no\s+bot[ãa]o\s+|na\s+aba\s+|na\s+guia\s+|no\s+menu\s+|no\s+item\s+|em\s+|no\s+|na\s+)?["']?([A-Za-zÀ-ú0-9_+→←\s-]{2,45})["']?$/i
  );
  if (
    namedClick &&
    !/\b(painel\s+admin|admin\.google|excluir|apagar|deletar|minha\s+tela)\b/i.test(namedClick[1])
  ) {
    const targetName = unquote(namedClick[1]);
    return {
      commands: [{ raw: `click "${targetName}"`, verb: 'click', label: targetName }],
      description: `Localizar e clicar no controle "${targetName}" via UI Automation`
    };
  }

  // 6. Compound Open + Type ("abrir bloco de notas e digitar X")
  const openAndType = cleaned.match(
    /^abr(?:ir|a)\s+(?:o\s+|a\s+)?(.+?)\s+e\s+(?:digitar?|digite|escrever?|escreva)\s+(.+)$/i
  );
  if (openAndType) {
    const appRaw = openAndType[1].trim().toLowerCase();
    const mappedApp = SAFE_APP_ALIASES[appRaw] || openAndType[1].trim();
    const textToType = unquote(openAndType[2]);
    return {
      commands: [
        { raw: `open "${mappedApp}"`, verb: 'open', text: mappedApp },
        { raw: `type "${textToType}"`, verb: 'type', text: textToType }
      ],
      description: `Abrir "${mappedApp}", aguardar foco e digitar texto`
    };
  }

  const openOnly = cleaned.match(/^abr(?:ir|a)\s+(?:o\s+|a\s+|pasta\s+)?([a-zA-ZÀ-ú0-9\s._-]+)$/i);
  if (openOnly) {
    const appRaw = openOnly[1].trim().toLowerCase();
    if (SAFE_APP_ALIASES[appRaw]) {
      const target = SAFE_APP_ALIASES[appRaw];
      return {
        commands: [{ raw: `open "${target}"`, verb: 'open', text: target }],
        description: `Abrir ${target}`
      };
    }
  }

  // 7. Focus window ("focar no Chrome" / "ir para janela Fluig")
  const focusMatch = cleaned.match(
    /^(?:focar?\s+(?:na\s+janela\s+|no\s+|na\s+|janela\s+)?|mudar\s+para\s+janela\s+|focus\s+)(.+)$/i
  );
  if (focusMatch) {
    const winTitle = unquote(focusMatch[1]);
    return {
      commands: [{ raw: `focus "${winTitle}"`, verb: 'focus', text: winTitle }],
      description: `Trazer janela "${winTitle}" para frente`
    };
  }

  // 8. Direct typing ("digitar Olá mundo" / "escreva teste")
  const typeMatch = cleaned.match(/^(?:digitar?|digite|escrever?|escreva|type)\s+(.+)$/i);
  if (typeMatch) {
    const txt = unquote(typeMatch[1]);
    return {
      commands: [{ raw: `type "${txt}"`, verb: 'type', text: txt }],
      description: 'Digitar texto na janela alvo'
    };
  }

  // 9. Direct key press ("pressionar ctrl+c" / "aperte enter")
  const pressMatch = cleaned.match(
    /^(?:pressionar?|pressione|aperte|apertar|press)\s+([a-zA-Z0-9+_-]+)$/i
  );
  if (pressMatch) {
    const chord = pressMatch[1].toLowerCase();
    return {
      commands: [{ raw: `press "${chord}"`, verb: 'press', text: chord }],
      description: `Pressionar atalho "${chord}" na janela alvo`
    };
  }

  return null;
}
