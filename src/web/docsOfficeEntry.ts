import { IsometricOffice3dViewport, OFFICE_STATIONS } from '../renderer/isometricOffice3d';
import type { AdventureHeroClass, OfficeMemberDto, OfficeSubZone } from '../shared/types';

let myHeroClass: AdventureHeroClass = 'guardian_tech';
let myArmorTint = '#EF4444';
let mySubZone: OfficeSubZone = 'fluig';
let myMood = 'working';
let myActivity = 'Sala Fluig: classificando chamado #10420';
let myBubble = 'Classificando #10420 automaticamente';

let peerSubZone: OfficeSubZone = 'warroom';
let peerMood = 'working';
let peerActivity = 'Revisando arquitetura do cluster';
let peerBubble = '';

let supSubZone: OfficeSubZone = 'google';
let supMood = 'idle';
let supActivity = 'Sala Google: Gmail & Chat sincronizados';
let supBubble = '';

let fluigCounts = { toClassify: 1, inAttendance: 2, paused: 3, googlePending: 1 };

function initThemeToggle(): void {
  const root = document.documentElement;
  const btn = document.getElementById('btn-theme-toggle');
  const lbl = document.getElementById('theme-toggle-label');

  const syncLabel = () => {
    const cur = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    if (lbl) {
      lbl.textContent = cur === 'dark' ? 'Modo Claro' : 'Modo Escuro';
    }
  };

  syncLabel();

  btn?.addEventListener('click', () => {
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try {
      localStorage.setItem('agents-office-theme', next);
    } catch {
      // Ignore storage restrictions
    }
    syncLabel();
  });
}

function buildLiveMembers(): OfficeMemberDto[] {
  const now = Date.now();
  return [
    {
      id: 'analista.01',
      displayName: 'Bot Simulado 01',
      role: 'infra',
      zone: 'desk',
      mood: myMood,
      activityText: myActivity,
      ...(myBubble ? { bubbleText: myBubble, bubbleAt: now } : {}),
      online: true,
      lastSeen: now,
      mascot: {
        agentType: 'diefra-hero-3d',
        agentName: 'Sentinela',
        subZone: mySubZone,
        heroClass: myHeroClass,
        weaponStyle: 'signature',
        offhandStyle: 'signature',
        showHeadgear: true,
        showCape: true,
        armorTint: myArmorTint,
        auraColor: '#F59E0B',
        accounts: {
          fluig: { authenticated: true, user: 'bot.infra01' },
          google: { authenticated: true, email: 'bot.infra01@simulado' }
        },
        crmSummary: {
          fluigToClassify: fluigCounts.toClassify,
          fluigInAttendance: fluigCounts.inAttendance,
          fluigPaused: fluigCounts.paused,
          googlePendingReplies: fluigCounts.googlePending
        }
      }
    },
    {
      id: 'analista.02',
      displayName: 'Bot Simulado 02',
      role: 'infra',
      zone: 'warroom',
      mood: peerMood,
      activityText: peerActivity,
      ...(peerBubble ? { bubbleText: peerBubble, bubbleAt: now } : {}),
      online: true,
      lastSeen: now,
      mascot: {
        name: 'Root',
        subZone: peerSubZone,
        shape: 'rpg-alchemist',
        color: '#9b51e0',
        accounts: {
          fluig: { authenticated: true, user: 'bot.infra02' },
          google: { authenticated: true, email: 'bot.infra02@simulado' }
        },
        crmSummary: {
          fluigToClassify: fluigCounts.toClassify,
          fluigInAttendance: fluigCounts.inAttendance,
          fluigPaused: fluigCounts.paused,
          googlePendingReplies: 0
        }
      }
    },
    {
      id: 'suporte.03',
      displayName: 'Bot Simulado 03',
      role: 'suporte',
      zone: 'desk',
      mood: supMood,
      activityText: supActivity,
      ...(supBubble ? { bubbleText: supBubble, bubbleAt: now } : {}),
      online: true,
      lastSeen: now,
      mascot: {
        agentType: 'diefra-hero-3d',
        agentName: 'Falcon',
        subZone: supSubZone,
        heroClass: 'rogue',
        weaponStyle: 'signature',
        offhandStyle: 'signature',
        showHeadgear: true,
        showCape: true,
        armorTint: '#10B981',
        auraColor: '#10B981',
        accounts: {
          fluig: { authenticated: true, user: 'bot.sup03' },
          google: { authenticated: true, email: 'bot.sup03@simulado' }
        },
        crmSummary: {
          fluigToClassify: fluigCounts.toClassify,
          fluigInAttendance: fluigCounts.inAttendance,
          fluigPaused: fluigCounts.paused,
          googlePendingReplies: 0
        }
      }
    }
  ];
}

function bootWebOffice(): void {
  initThemeToggle();

  const stageEl = document.getElementById('web-office-3d-stage');
  const statusEl = document.getElementById('live-telemetry-line');
  if (!stageEl) return;

  const setStatus = (badge: string, detail: string) => {
    if (!statusEl) return;
    statusEl.innerHTML = `<span class="tele-badge">${badge}</span><span>${detail}</span>`;
  };

  const syncZonePills = () => {
    document.querySelectorAll<HTMLButtonElement>('[data-zone]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.zone === mySubZone);
    });
  };

  const viewport = new IsometricOffice3dViewport({
    container: stageEl,
    loadBinary: async (fileName: string) => {
      const res = await fetch(`./models/${encodeURIComponent(fileName)}`);
      if (!res.ok) {
        throw new Error(`Falha ao carregar modelo 3D ${fileName} (${res.status})`);
      }
      const ab = await res.arrayBuffer();
      return new Uint8Array(ab);
    },
    onSelectSubZone: (subZone) => {
      stopAutoTour();
      mySubZone = subZone;
      myMood = subZone === 'lounge' ? 'idle' : 'working';
      const label = OFFICE_STATIONS[subZone]?.label || subZone;
      myActivity = `Atuando em ${label}`;
      myBubble = `Indo para ${label}`;
      syncZonePills();
      viewport.syncMembers(buildLiveMembers(), 'analista.01');
      setStatus('presence:update', `Bot deslocado para <strong>${label}</strong> (${subZone}).`);
    },
    onClickMember: (member) => {
      const chatInp = document.getElementById('demo-chat-input') as HTMLInputElement | null;
      if (chatInp) {
        chatInp.value = `@${member.id} status?`;
        chatInp.focus();
      }
    }
  });

  const pushSync = () => {
    syncZonePills();
    viewport.syncMembers(buildLiveMembers(), 'analista.01');
  };

  pushSync();

  document.querySelectorAll<HTMLButtonElement>('[data-zone]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopAutoTour();
      const z = (btn.dataset.zone as OfficeSubZone) || 'bancada';
      mySubZone = z;
      myMood = z === 'lounge' ? 'idle' : 'working';
      const label = OFFICE_STATIONS[z]?.label || z;
      myActivity = `Operando em ${label}`;
      myBubble = `Na ${label}`;
      pushSync();
      setStatus('sala', `Bot movido para <strong>${label}</strong>.`);
    });
  });

  const clsSel = document.getElementById('sel-demo-hero') as HTMLSelectElement | null;
  clsSel?.addEventListener('change', () => {
    myHeroClass = (clsSel.value as AdventureHeroClass) || 'guardian_tech';
    myBubble = 'Classe 3D atualizada';
    pushSync();
    setStatus('modelo 3d', `Classe alterada para <strong>${clsSel.options[clsSel.selectedIndex].text}</strong>.`);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-tint]').forEach((sw) => {
    sw.addEventListener('click', () => {
      document.querySelectorAll('[data-tint]').forEach((b) => b.classList.remove('active'));
      sw.classList.add('active');
      myArmorTint = sw.dataset.tint || 'original';
      pushSync();
    });
  });

  document.getElementById('btn-demo-reset-cam')?.addEventListener('click', () => {
    viewport.resetCamera();
  });

  const chatForm = document.getElementById('demo-chat-form') as HTMLFormElement | null;
  const chatInput = document.getElementById('demo-chat-input') as HTMLInputElement | null;
  chatForm?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const txt = chatInput?.value.trim() || '';
    if (!txt) return;
    if (chatInput) chatInput.value = '';
    myBubble = txt;
    if (txt.startsWith('@analista.02') || txt.toLowerCase().includes('@bot')) {
      peerBubble = '[Simulado] Online na War Room · Cluster OK';
    }
    pushSync();
    setStatus('office:chat', `Mensagem simulada transmitida: "${txt}"`);
  });

  let scenarioTimer: ReturnType<typeof setTimeout> | null = null;
  let autoTourTimer: ReturnType<typeof setInterval> | null = null;

  function clearStepTimers() {
    if (scenarioTimer) {
      clearTimeout(scenarioTimer);
      scenarioTimer = null;
    }
  }

  function stopAutoTour() {
    clearStepTimers();
    if (autoTourTimer) {
      clearInterval(autoTourTimer);
      autoTourTimer = null;
      document.getElementById('btn-auto-tour')?.classList.remove('active');
    }
  }

  const runScenario = (id: string) => {
    clearStepTimers();
    document.querySelectorAll('[data-sim]').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.sim === id);
    });

    if (id === 'fluig_classify') {
      fluigCounts = { toClassify: 2, inAttendance: 1, paused: 3, googlePending: 1 };
      mySubZone = 'fluig';
      myMood = 'working';
      myActivity = 'Sala Fluig: classificando chamado #10420';
      myBubble = 'Classificando #10420 automaticamente';
      peerBubble = '';
      pushSync();
      setStatus(
        'fluig crm',
        'Bot caminha até a <strong>Sala Fluig CRM</strong>, senta na estação e atualiza o Kanban 75" ao vivo.'
      );
      scenarioTimer = setTimeout(() => {
        fluigCounts = { toClassify: 1, inAttendance: 2, paused: 3, googlePending: 1 };
        myMood = 'idle';
        myBubble = 'Chamado #10420 em atendimento ✓';
        pushSync();
      }, 2800);
    } else if (id === 'chained_drives') {
      mySubZone = 'fluig';
      myMood = 'working';
      myActivity = 'Sala Fluig: lendo solicitante e pastas (#10425)';
      myBubble = 'Extraindo dados do chamado #10425...';
      pushSync();
      setStatus(
        'encadeamento 1/2',
        'Lê o protocolo na <strong>Sala Fluig</strong> e retém na memória o solicitante e a lista de pastas.'
      );
      scenarioTimer = setTimeout(() => {
        mySubZone = 'google';
        myMood = 'alert';
        myActivity = 'Safety Gate (Sala Google): aprovar lote ACL';
        myBubble = 'Plan/Commit SHA-256 aguardando aprovação';
        pushSync();
        setStatus(
          'encadeamento 2/2',
          'Desloca-se para a <strong>Sala Google</strong> e exige confirmação local antes de aplicar permissões.'
        );
        scenarioTimer = setTimeout(() => {
          myMood = 'working';
          myBubble = 'Permissões aplicadas ✓';
          myActivity = 'Sala Google: lote concluído';
          pushSync();
        }, 2800);
      }, 3000);
    } else if (id === 'google_notify') {
      fluigCounts.googlePending = 3;
      mySubZone = 'google';
      myMood = 'working';
      myActivity = 'Sala Google: respondendo Gmail / Google Chat';
      myBubble = 'Tratando notificação no Google Chat...';
      supSubZone = 'google';
      supBubble = 'Sincronizando agenda';
      pushSync();
      setStatus(
        'google workspace',
        'Notificações de Gmail e Chat levam o bot para a <strong>Sala Google</strong> na sessão autenticada.'
      );
      scenarioTimer = setTimeout(() => {
        fluigCounts.googlePending = 1;
        myMood = 'idle';
        myBubble = 'Notificação respondida ✓';
        pushSync();
      }, 3000);
    } else if (id === 'peer_mention') {
      peerSubZone = 'warroom';
      peerMood = 'working';
      peerBubble = '@analista.01 liberar pasta Projeto-02';
      mySubZone = 'google';
      myMood = 'alert';
      myActivity = 'Pedido de @Bot02 aguardando aprovação local';
      myBubble = 'Cartão Plan/Commit aberto localmente';
      pushSync();
      setStatus(
        '@menção soberana',
        'Pedidos de mutação entre agentes nunca executam sozinhos: abrem aprovação local na estação de destino.'
      );
    } else if (id === 'freefall_rag') {
      mySubZone = 'warroom';
      myMood = 'working';
      myActivity = 'Controle de tela Freefall + RAG AppNotes';
      myBubble = 'Modo Guide/Drive + Notas RAG ativas';
      peerSubZone = 'proxmox';
      peerActivity = 'Verificando containers no Data Center';
      peerBubble = 'Nodes saudáveis ✓';
      pushSync();
      setStatus(
        'freefall + rag',
        'Leitura de tela em RAM volátil com injeção de notas RAG por janela e parada imediata em Esc.'
      );
    } else if (id === 'coffee_break') {
      mySubZone = 'lounge';
      myMood = 'idle';
      myActivity = 'No Café & Convivência · Disponível';
      myBubble = 'Pausa para o café ☕';
      supSubZone = 'lounge';
      supBubble = 'Disponível na convivência';
      pushSync();
      setStatus(
        'ociosidade (4 min)',
        'Após 4 minutos sem tarefas nem pendências de Safety Gate, os bots caminham até o <strong>Café</strong>.'
      );
    }
  };

  document.querySelectorAll<HTMLButtonElement>('[data-sim]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopAutoTour();
      runScenario(btn.dataset.sim || 'fluig_classify');
    });
  });

  const tourOrder = [
    'fluig_classify',
    'chained_drives',
    'google_notify',
    'peer_mention',
    'freefall_rag',
    'coffee_break'
  ];
  let tourIdx = 0;

  const startAutoTour = () => {
    if (autoTourTimer) return;
    document.getElementById('btn-auto-tour')?.classList.add('active');
    runScenario(tourOrder[tourIdx]);
    autoTourTimer = setInterval(() => {
      tourIdx = (tourIdx + 1) % tourOrder.length;
      runScenario(tourOrder[tourIdx]);
    }, 6800);
  };

  document.getElementById('btn-auto-tour')?.addEventListener('click', () => {
    if (autoTourTimer) {
      stopAutoTour();
    } else {
      startAutoTour();
    }
  });

  startAutoTour();
}

window.addEventListener('DOMContentLoaded', bootWebOffice);
