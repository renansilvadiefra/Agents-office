const ROOMS = {
  fluig: {
    id: 'fluig',
    label: 'Sala Fluig CRM',
    sub: 'TV 75" Kanban + Cadeiras',
    x: 28,
    y: 34,
    w: 175,
    h: 185,
    fill: 'rgba(14, 116, 144, 0.28)',
    stroke: '#06b6d4',
    seat: { x: 114, y: 142 }
  },
  google: {
    id: 'google',
    label: 'Sala Google',
    sub: 'TV 75" Gmail/Chat/Drive',
    x: 28,
    y: 238,
    w: 175,
    h: 192,
    fill: 'rgba(30, 58, 138, 0.32)',
    stroke: '#4285f4',
    seat: { x: 118, y: 342 }
  },
  warroom: {
    id: 'warroom',
    label: 'War Room (Vidro)',
    sub: 'Conferência & Freefall',
    x: 218,
    y: 34,
    w: 168,
    h: 185,
    fill: 'rgba(127, 29, 29, 0.22)',
    stroke: '#ef4444',
    seat: { x: 302, y: 146 }
  },
  bancada: {
    id: 'bancada',
    label: 'Bancadas TI',
    sub: 'Ilha Open-Plan (4 Mesas)',
    x: 218,
    y: 238,
    w: 168,
    h: 192,
    fill: 'rgba(245, 158, 11, 0.16)',
    stroke: '#f59e0b',
    seat: { x: 298, y: 344 }
  },
  noc: {
    id: 'noc',
    label: 'Central NOC',
    sub: 'Videowall Triplo SLA',
    x: 400,
    y: 34,
    w: 155,
    h: 185,
    fill: 'rgba(56, 189, 248, 0.16)',
    stroke: '#38bdf8',
    seat: { x: 478, y: 142 }
  },
  lounge: {
    id: 'lounge',
    label: 'Café & Convivência',
    sub: 'Bistrô & Espresso Bar',
    x: 400,
    y: 238,
    w: 155,
    h: 192,
    fill: 'rgba(16, 185, 129, 0.16)',
    stroke: '#10b981',
    seat: { x: 476, y: 338 }
  },
  proxmox: {
    id: 'proxmox',
    label: 'Data Center',
    sub: '3 Racks 42U Proxmox',
    x: 570,
    y: 34,
    w: 162,
    h: 185,
    fill: 'rgba(15, 23, 42, 0.72)',
    stroke: '#14b8a6',
    seat: { x: 650, y: 152 }
  },
  lab: {
    id: 'lab',
    label: 'Lab Hardware',
    sub: 'Manta ESD & Peças',
    x: 570,
    y: 238,
    w: 162,
    h: 192,
    fill: 'rgba(88, 28, 135, 0.22)',
    stroke: '#a855f7',
    seat: { x: 645, y: 342 }
  }
};

const SCENARIOS = {
  fluig_classify: {
    title: '1. Classificação Automática no Fluig CRM',
    desc: 'Ao classificar um chamado no CRM (ou pedir triagem no chat), o watcher detecta o evento em tempo real e caminha com o boneco 3D até a Sala Exclusiva Fluig CRM.',
    sequence: [
      {
        room: 'fluig',
        mood: 'working',
        bubble: 'Classificando #36560...',
        fluigCounts: [0, 2, 3],
        layer: 'Watcher CRM -> IPC',
        title: 'Evento Fluig Detectado',
        detail: 'POST /api/fluig/tickets/36560/classify dispara telemetria de domínio "fluig".'
      },
      {
        room: 'fluig',
        mood: 'working',
        bubble: 'Movendo etapa DFE_023 -> 58',
        fluigCounts: [0, 2, 3],
        layer: 'OfficeHub WebSocket',
        title: 'Caminhada até a Sala Fluig CRM',
        detail: 'Agente envia presence:update (subZone: "fluig") e senta diante da TV 75" do Kanban.'
      },
      {
        room: 'fluig',
        mood: 'idle',
        bubble: 'Chamado em atendimento ✓',
        fluigCounts: [0, 2, 3],
        layer: 'Three.js Live CanvasTexture',
        title: 'TV 75" Fluig Atualizada',
        detail: 'A TV renderiza ao vivo a coluna "Em Atendimento (2)" e a conta Fluig autenticada.'
      }
    ]
  },
  chained_drives: {
    title: '2. Missão Encadeada (Fluig #36551 → Lote Google Drive)',
    desc: 'O Orquestrador Cognitivo inspeciona o protocolo na Sala Fluig, extrai o e-mail do solicitante + códigos de obras na memória de trabalho e caminha para a Sala Google.',
    sequence: [
      {
        room: 'fluig',
        mood: 'working',
        bubble: 'Lendo protocolo #36551...',
        fluigCounts: [1, 1, 3],
        layer: 'Orchestrator + FluigWorker',
        title: 'Etapa 1 na Sala Fluig',
        detail: 'Inspeciona #36551 e extrai solicitante.obra@empresa + lista de códigos de pastas.'
      },
      {
        room: 'google',
        mood: 'alert',
        bubble: 'Safety Gate: aprovar ACL?',
        fluigCounts: [1, 1, 3],
        layer: 'PolicyKernel SHA-256',
        title: 'Etapa 2 na Sala Google (Plan)',
        detail: 'Boneco caminha até a Sala Google e gera cartão Plan/Commit assinado com SHA-256.'
      },
      {
        room: 'google',
        mood: 'working',
        bubble: 'Drives liberados com sucesso!',
        fluigCounts: [0, 2, 3],
        layer: 'Google Drive ACL Commit',
        title: 'Etapa 3 Aprovada & Auditada',
        detail: 'Após aprovação local, aplica permissões idempotentes e grava recibo no SQLite.'
      }
    ]
  },
  google_notify: {
    title: '3. Notificação de E-mail / Google Chat',
    desc: 'Quando uma mensagem chega no Gmail ou Google Chat (ou uma resposta é enviada), o boneco se desloca automaticamente para a Sala Exclusiva Google Workspace.',
    sequence: [
      {
        room: 'google',
        mood: 'working',
        bubble: 'Nova msg Google Chat!',
        fluigCounts: [1, 1, 3],
        layer: 'Auto-Watcher Google',
        title: 'Notificação Recebida',
        detail: 'Sincronizador detecta pendência no Gmail/Chat e move o boneco para subZone "google".'
      },
      {
        room: 'google',
        mood: 'working',
        bubble: 'Rascunhando resposta IA...',
        fluigCounts: [1, 1, 3],
        layer: 'Gemini Flash Drafter',
        title: 'Elaboração Assistida na Sala Google',
        detail: 'Sentado sob a barra de 4 cores do Google, prepara rascunho vinculado à conta do operador.'
      },
      {
        room: 'google',
        mood: 'idle',
        bubble: 'Notificação enviada ✓',
        fluigCounts: [1, 1, 3],
        layer: 'Transparência de Contas',
        title: 'TV Google 75" Sincronizada',
        detail: 'Atualiza contador de pendências na TV 3D mantendo transparência de quem respondeu.'
      }
    ]
  },
  peer_mention: {
    title: '4. Cooperação @menção entre Colegas na Rede',
    desc: 'Um colega na War Room menciona @agente no chat da sala. O sistema coopera com segurança sem permitir tomada remota de tela ou execução sem aprovação.',
    sequence: [
      {
        room: 'bancada',
        mood: 'working',
        peerBubble: '@agente liberar pasta Obra-02',
        bubble: 'Pedido recebido da sala!',
        fluigCounts: [1, 1, 3],
        layer: 'OfficeHub Mention Parser',
        title: 'Menção Recebida via WebSocket',
        detail: 'Filtra loops de bot ([DiefraHero]) e bloqueia qualquer tentativa remota de Freefall.'
      },
      {
        room: 'google',
        mood: 'alert',
        peerBubble: 'Aguardando lá!',
        bubble: 'Aguardando aprovação local',
        fluigCounts: [1, 1, 3],
        layer: 'Soberania da Estação Local',
        title: 'Cartão Delegado na Tela do Dono',
        detail: 'Caminha à Sala Google e exibe o ActionPreviewCard exclusivamente para o dono do PC aprovar.'
      }
    ]
  },
  freefall_rag: {
    title: '5. Controle de Tela Freefall + RAG por Aplicativo',
    desc: 'Para automação visual na área de trabalho, o agente vai à War Room, consulta as notas RAG do aplicativo ativo e respeita os 4 modos de segurança.',
    sequence: [
      {
        room: 'warroom',
        mood: 'working',
        bubble: 'RAG AppNotes carregado',
        fluigCounts: [1, 1, 3],
        layer: 'AppNotes RAG + RAM Vision',
        title: 'Injeção de Memória por Aplicativo',
        detail: 'Captura janela em RAM volátil (zero disco) e anexa regras específicas do app em foco.'
      },
      {
        room: 'warroom',
        mood: 'working',
        bubble: 'Modo Guide / Drive ativo',
        fluigCounts: [1, 1, 3],
        layer: 'Freefall Win32 Bridge',
        title: 'Atuação com Kill-Switch (Esc)',
        detail: 'Executa cliques/atalhos cedendo foco limpo à janela alvo e bloqueia exclusões de arquivos.'
      }
    ]
  }
};

const canvas = document.getElementById('office-sim-canvas');
const ctx = canvas.getContext('2d');

const agentAlpha = {
  name: 'Agente Alpha · Guardião Tech',
  color: '#ef4444',
  aura: '#f59e0b',
  x: ROOMS.fluig.seat.x,
  y: ROOMS.fluig.seat.y,
  targetX: ROOMS.fluig.seat.x,
  targetY: ROOMS.fluig.seat.y,
  room: 'fluig',
  mood: 'working',
  bubble: 'Classificando #36560...'
};

const agentPeer = {
  name: 'Colega · Alquimista (Root)',
  color: '#9b51e0',
  aura: '#9b51e0',
  x: ROOMS.warroom.seat.x + 26,
  y: ROOMS.warroom.seat.y + 12,
  bubble: 'Monitorando infra'
};

let liveFluigCounts = [0, 2, 3];
let stepTimer = null;
let currentScenarioKey = 'fluig_classify';
let currentStepIdx = 0;

function renderInspector(scenarioKey, stepIdx) {
  const sc = SCENARIOS[scenarioKey];
  const step = sc.sequence[stepIdx];

  document.getElementById('sim-scenario-title').textContent = sc.title;
  document.getElementById('sim-scenario-desc').textContent = sc.desc;

  const stepsEl = document.getElementById('pipeline-steps');
  stepsEl.innerHTML = '';
  sc.sequence.forEach((s, idx) => {
    const div = document.createElement('div');
    div.className = `pipe-step ${idx < stepIdx ? 'done' : idx === stepIdx ? 'active' : ''}`;
    div.innerHTML = `
      <div class="pipe-step-top">
        <span>${idx + 1}. ${s.title}</span>
        <span class="pipe-layer">${s.layer}</span>
      </div>
      <div class="pipe-desc">${s.detail}</div>
    `;
    stepsEl.appendChild(div);
  });

  const payload = {
    type: 'presence:update',
    zone: step.room === 'warroom' ? 'warroom' : step.room === 'proxmox' || step.room === 'lab' ? 'rack' : step.room === 'lounge' ? 'lounge' : 'desk',
    mood: step.mood,
    activityText: step.bubble,
    mascot: {
      agentType: 'diefra-hero-3d',
      subZone: step.room,
      heroClass: 'guardian_tech',
      armorTint: '#EF4444',
      auraColor: '#F59E0B',
      accounts: {
        fluig: { authenticated: true, user: 'analista.01' },
        google: { authenticated: true, email: 'analista.01@empresa' }
      }
    }
  };
  document.getElementById('ws-payload-code').textContent = JSON.stringify(payload, null, 2);
}

function applyStep(scenarioKey, stepIdx) {
  const sc = SCENARIOS[scenarioKey];
  const step = sc.sequence[stepIdx];
  const targetRoom = ROOMS[step.room] || ROOMS.bancada;

  agentAlpha.room = step.room;
  agentAlpha.targetX = targetRoom.seat.x;
  agentAlpha.targetY = targetRoom.seat.y;
  agentAlpha.mood = step.mood;
  agentAlpha.bubble = step.bubble;
  agentPeer.bubble = step.peerBubble || 'Revisando cluster';
  liveFluigCounts = step.fluigCounts || [1, 1, 3];

  renderInspector(scenarioKey, stepIdx);
}

function runScenario(scenarioKey) {
  currentScenarioKey = scenarioKey;
  currentStepIdx = 0;
  if (stepTimer) clearInterval(stepTimer);

  document.querySelectorAll('.scenario-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scenario === scenarioKey);
  });

  applyStep(scenarioKey, 0);
  const sc = SCENARIOS[scenarioKey];
  if (sc.sequence.length > 1) {
    stepTimer = setInterval(() => {
      currentStepIdx = (currentStepIdx + 1) % sc.sequence.length;
      applyStep(scenarioKey, currentStepIdx);
    }, 3400);
  }
}

document.querySelectorAll('.scenario-btn').forEach((btn) => {
  btn.addEventListener('click', () => runScenario(btn.dataset.scenario));
});

canvas.addEventListener('click', (ev) => {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const mx = (ev.clientX - rect.left) * scaleX;
  const my = (ev.clientY - rect.top) * scaleY;

  for (const r of Object.values(ROOMS)) {
    if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
      if (stepTimer) clearInterval(stepTimer);
      agentAlpha.room = r.id;
      agentAlpha.targetX = r.seat.x;
      agentAlpha.targetY = r.seat.y;
      agentAlpha.mood = 'working';
      agentAlpha.bubble = `Atuando em ${r.label}`;
      document.getElementById('ws-payload-code').textContent = JSON.stringify(
        {
          type: 'presence:update',
          mood: 'working',
          activityText: `Caminhou até ${r.label}`,
          mascot: { subZone: r.id, heroClass: 'guardian_tech', armorTint: '#EF4444' }
        },
        null,
        2
      );
      break;
    }
  }
});

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function drawRoomTv(x, y, w, kind, t) {
  ctx.fillStyle = '#070b14';
  roundRect(ctx, x, y, w, 34, 5);
  ctx.fill();
  ctx.strokeStyle = kind === 'fluig' ? '#22d3ee' : '#60a5fa';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (kind === 'fluig') {
    const cols = ['#f59e0b', '#38bdf8', '#10b981'];
    for (let i = 0; i < 3; i++) {
      const cw = (w - 16) / 3;
      const cx = x + 5 + i * (cw + 3);
      ctx.fillStyle = '#132038';
      ctx.fillRect(cx, y + 6, cw, 22);
      ctx.fillStyle = cols[i];
      ctx.fillRect(cx, y + 6, cw, 3);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 9px Segoe UI';
      ctx.fillText(String(liveFluigCounts[i]), cx + cw * 0.4, y + 21);
    }
  } else {
    const gCols = ['#4285F4', '#EA4335', '#FBBC05', '#34A853'];
    const seg = (w - 8) / 4;
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = gCols[i];
      ctx.fillRect(x + 4 + i * seg, y + 3, seg, 3);
    }
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 8.5px Segoe UI';
    ctx.fillText('GMAIL · CHAT · DRIVE', x + 10, y + 21);
    ctx.fillStyle = Math.sin(t * 4) > 0 ? '#34d399' : '#60a5fa';
    ctx.beginPath();
    ctx.arc(x + w - 12, y + 18, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawAgent(ag, t, isWalking) {
  // Rune Aura Ring + Orbiting Motes
  ctx.save();
  ctx.translate(ag.x, ag.y);
  ctx.strokeStyle = ag.aura;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, 10, 17, 9, 0, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 4; i++) {
    const a = t * 2.2 + (i * Math.PI) / 2;
    const mx = Math.cos(a) * 18;
    const my = 10 + Math.sin(a) * 8;
    ctx.fillStyle = ag.aura;
    ctx.beginPath();
    ctx.arc(mx, my, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }

  const bob = isWalking ? Math.abs(Math.sin(t * 12)) * 4 : Math.sin(t * 2.6) * 1.5;

  // Body & Head
  ctx.fillStyle = ag.color;
  roundRect(ctx, -9, -8 - bob, 18, 17, 5);
  ctx.fill();

  ctx.fillStyle = ag.color === '#ef4444' ? '#ef4444' : '#f6d0b1';
  roundRect(ctx, -11, -24 - bob, 22, 16, 6);
  ctx.fill();

  // Eyes / Visor
  ctx.fillStyle = '#090d16';
  ctx.beginPath();
  ctx.arc(-4.5, -16 - bob, 2.4, 0, Math.PI * 2);
  ctx.arc(4.5, -16 - bob, 2.4, 0, Math.PI * 2);
  ctx.fill();

  // Overhead Speech Bubble
  if (ag.bubble) {
    ctx.font = 'bold 10px Segoe UI';
    const tw = ctx.measureText(ag.bubble).width + 14;
    ctx.fillStyle = '#fffbeb';
    roundRect(ctx, -tw / 2, -52 - bob, tw, 19, 6);
    ctx.fill();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.fillText(ag.bubble, -tw / 2 + 7, -39 - bob);
  }

  // Nameplate
  ctx.font = 'bold 9.5px Segoe UI';
  const nw = ctx.measureText(ag.name).width + 12;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  roundRect(ctx, -nw / 2, 18, nw, 16, 8);
  ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(ag.name, -nw / 2 + 6, 29);

  ctx.restore();
}

function animate(nowMs) {
  const t = nowMs * 0.001;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Outer Isometric Plinth Frame
  ctx.fillStyle = '#131d33';
  roundRect(ctx, 14, 18, canvas.width - 28, canvas.height - 34, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.32)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Corridor Aisle Label
  ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.font = 'bold 10px Segoe UI';
  ctx.fillText('CORREDOR CENTRAL DO ESCRITÓRIO COMPARTILHADO 2.5D', 245, 231);

  // Draw all 8 Corporate Zones
  for (const r of Object.values(ROOMS)) {
    const isTarget = agentAlpha.room === r.id;
    ctx.fillStyle = r.fill;
    roundRect(ctx, r.x, r.y, r.w, r.h, 10);
    ctx.fill();

    ctx.strokeStyle = isTarget ? '#fbbf24' : r.stroke;
    ctx.lineWidth = isTarget ? 2.4 : 1.3;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px Segoe UI';
    ctx.fillText(r.label, r.x + 10, r.y + 20);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 10px Segoe UI';
    ctx.fillText(r.sub, r.x + 10, r.y + 34);

    // Draw Live 75" TVs in Sala Fluig & Sala Google
    if (r.id === 'fluig') {
      drawRoomTv(r.x + 14, r.y + 44, r.w - 28, 'fluig', t);
    } else if (r.id === 'google') {
      drawRoomTv(r.x + 14, r.y + 44, r.w - 28, 'google', t);
    } else if (r.id === 'proxmox') {
      // Blinking 42U Server Racks
      for (let k = 0; k < 3; k++) {
        const rx = r.x + 18 + k * 44;
        ctx.fillStyle = '#090d16';
        roundRect(ctx, rx, r.y + 48, 34, 52, 4);
        ctx.fill();
        for (let b = 0; b < 4; b++) {
          ctx.fillStyle = Math.sin(t * 5 + k + b) > -0.3 ? '#22c55e' : '#0ea5e9';
          ctx.fillRect(rx + 6, r.y + 55 + b * 10, 22, 3);
        }
      }
    }

    // Draw workstation desk & chair icon near seat
    ctx.fillStyle = 'rgba(226, 171, 116, 0.65)';
    roundRect(ctx, r.seat.x - 24, r.seat.y - 36, 48, 14, 4);
    ctx.fill();
  }

  // Smooth Walking Interpolation for Agent Alpha
  const dx = agentAlpha.targetX - agentAlpha.x;
  const dy = agentAlpha.targetY - agentAlpha.y;
  const dist = Math.hypot(dx, dy);
  let walking = false;
  if (dist > 1.8) {
    walking = true;
    agentAlpha.x += dx * 0.065;
    agentAlpha.y += dy * 0.065;
  } else {
    agentAlpha.x = agentAlpha.targetX;
    agentAlpha.y = agentAlpha.targetY;
  }

  drawAgent(agentPeer, t + 1.7, false);
  drawAgent(agentAlpha, t, walking);

  requestAnimationFrame(animate);
}

runScenario('fluig_classify');
requestAnimationFrame(animate);
