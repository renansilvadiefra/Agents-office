import { IsometricOffice3dViewport, OFFICE_STATIONS } from '../renderer/isometricOffice3d';
import type { AdventureHeroClass, OfficeMemberDto, OfficeSubZone } from '../shared/types';

let myHeroClass: AdventureHeroClass = 'guardian_tech';
let myArmorTint = '#EF4444';
let mySubZone: OfficeSubZone = 'fluig';
let myMood = 'working';
let myActivity = 'Sala Fluig: classificando chamado #36560';
let myBubble = 'Classificando #36560 automaticamente';

let peerSubZone: OfficeSubZone = 'warroom';
let peerMood = 'working';
let peerActivity = 'Revisando arquitetura do cluster';
let peerBubble = '';

let supSubZone: OfficeSubZone = 'google';
let supMood = 'idle';
let supActivity = 'Sala Google: Gmail & Chat sincronizados';
let supBubble = '';

let fluigCounts = { toClassify: 1, inAttendance: 2, paused: 3, googlePending: 1 };

function buildLiveMembers(): OfficeMemberDto[] {
  const now = Date.now();
  return [
    {
      id: 'analista.01',
      displayName: 'Agente Principal',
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
          fluig: { authenticated: true, user: 'analista.01' },
          google: { authenticated: true, email: 'analista.01@empresa' }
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
      displayName: 'Colega Infra',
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
          fluig: { authenticated: true, user: 'analista.02' },
          google: { authenticated: true, email: 'analista.02@empresa' }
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
      displayName: 'Agente Suporte',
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
          fluig: { authenticated: true, user: 'suporte.03' },
          google: { authenticated: true, email: 'suporte.03@empresa' }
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
  const stageEl = document.getElementById('web-office-3d-stage');
  const statusEl = document.getElementById('live-telemetry-line');
  if (!stageEl) return;

  const setStatus = (badge: string, detail: string) => {
    if (!statusEl) return;
    statusEl.innerHTML = `<span class="tele-badge">${badge}</span> <span>${detail}</span>`;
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
      myBubble = `Caminhando para ${label}`;
      syncZonePills();
      viewport.syncMembers(buildLiveMembers(), 'analista.01');
      setStatus('WebSocket presence:update', `Agente deslocado para <strong>${label}</strong> (${subZone})`);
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

  // Room buttons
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
      setStatus('Navegação 3D', `Você moveu o herói 3D para <strong>${label}</strong>.`);
    });
  });

  // Hero Class switcher
  const clsSel = document.getElementById('sel-demo-hero') as HTMLSelectElement | null;
  clsSel?.addEventListener('change', () => {
    myHeroClass = (clsSel.value as AdventureHeroClass) || 'guardian_tech';
    myBubble = 'Classe 3D atualizada!';
    pushSync();
    setStatus('Salão de Heróis 3D', `Modelo GLB trocado ao vivo para <strong>${clsSel.options[clsSel.selectedIndex].text}</strong>.`);
  });

  // Armor Tint swatches
  document.querySelectorAll<HTMLButtonElement>('[data-tint]').forEach((sw) => {
    sw.addEventListener('click', () => {
      document.querySelectorAll('[data-tint]').forEach((b) => b.classList.remove('active'));
      sw.classList.add('active');
      myArmorTint = sw.dataset.tint || 'original';
      pushSync();
    });
  });

  // Reset camera
  document.getElementById('btn-demo-reset-cam')?.addEventListener('click', () => {
    viewport.resetCamera();
  });

  // Live bubble chat form
  const chatForm = document.getElementById('demo-chat-form') as HTMLFormElement | null;
  const chatInput = document.getElementById('demo-chat-input') as HTMLInputElement | null;
  chatForm?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const txt = chatInput?.value.trim() || '';
    if (!txt) return;
    if (chatInput) chatInput.value = '';
    myBubble = txt;
    if (txt.startsWith('@analista.02') || txt.toLowerCase().includes('@colega')) {
      peerBubble = '[Auto] Online na War Room · Cluster OK!';
    }
    pushSync();
    setStatus('office:chat', `Balão transmitido na sala: "${txt}"`);
  });

  // Automated Scenarios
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
      myActivity = 'Sala Fluig: classificando chamado #36560';
      myBubble = 'Classificando #36560 -> Etapa 58';
      peerBubble = '';
      pushSync();
      setStatus(
        'Watcher Fluig CRM → Sala Fluig',
        'Ao classificar um chamado, o boneco caminha até a <strong>Sala Fluig CRM</strong>, senta na cadeira e atualiza a TV 75" do Kanban ao vivo.'
      );
      scenarioTimer = setTimeout(() => {
        fluigCounts = { toClassify: 1, inAttendance: 2, paused: 3, googlePending: 1 };
        myMood = 'idle';
        myBubble = 'Chamado #36560 em atendimento ✓';
        pushSync();
      }, 2800);
    } else if (id === 'chained_drives') {
      mySubZone = 'fluig';
      myMood = 'working';
      myActivity = 'Sala Fluig: extraindo solicitante e obras (#36551)';
      myBubble = 'Lendo chamado #36551 no Fluig...';
      pushSync();
      setStatus(
        'Orquestrador Cognitivo (Passo 1/2)',
        'Lê o protocolo #36551 na <strong>Sala Fluig</strong> e guarda na memória o e-mail do solicitante + códigos das obras.'
      );
      scenarioTimer = setTimeout(() => {
        mySubZone = 'google';
        myMood = 'alert';
        myActivity = 'Safety Gate (Sala Google): aprovar lote de Drives';
        myBubble = 'Safety Gate SHA-256: aprovar ACL?';
        pushSync();
        setStatus(
          'Encadeamento → Sala Google (Passo 2/2)',
          'Caminha automaticamente para a <strong>Sala Google</strong> e gera o cartão <code>Plan / Commit</code> assinado com SHA-256.'
        );
        scenarioTimer = setTimeout(() => {
          myMood = 'working';
          myBubble = 'Drives liberados com sucesso ✓';
          myActivity = 'Sala Google: lote ACL concluído';
          pushSync();
        }, 2800);
      }, 3000);
    } else if (id === 'google_notify') {
      fluigCounts.googlePending = 3;
      mySubZone = 'google';
      myMood = 'working';
      myActivity = 'Sala Google: respondendo notificação Gmail / Chat';
      myBubble = 'Nova msg no Google Chat! Elaborando resposta...';
      supSubZone = 'google';
      supBubble = 'Sincronizando agenda';
      pushSync();
      setStatus(
        'Auto-Watcher Gmail & Chat → Sala Google',
        'Ao receber ou enviar notificação no Gmail/Google Chat, o boneco vai para a <strong>Sala Google</strong> sob a barra de 4 cores.'
      );
      scenarioTimer = setTimeout(() => {
        fluigCounts.googlePending = 1;
        myMood = 'idle';
        myBubble = 'Resposta enviada na conta autenticada ✓';
        pushSync();
      }, 3000);
    } else if (id === 'peer_mention') {
      peerSubZone = 'warroom';
      peerMood = 'working';
      peerBubble = '@analista.01 liberar pasta Obra-02';
      mySubZone = 'google';
      myMood = 'alert';
      myActivity = 'Pedido de @Colega aguardando aprovação local';
      myBubble = 'Cartão Plan/Commit aberto na minha tela!';
      pushSync();
      setStatus(
        'Cooperação @menção + Soberania Local',
        'O colega pediu uma ação na sala: o controle de tela remoto é bloqueado e a mutação abre um cartão local exigindo sua aprovação.'
      );
    } else if (id === 'freefall_rag') {
      mySubZone = 'warroom';
      myMood = 'working';
      myActivity = 'Operando controle de tela Freefall + RAG AppNotes';
      myBubble = 'Modo Guide/Drive + Notas RAG ativas';
      peerSubZone = 'proxmox';
      peerActivity = 'Inspecionando containers Proxmox';
      peerBubble = 'Cluster saudável ✓';
      pushSync();
      setStatus(
        'Freefall + RAG Contextual por Aplicativo',
        'Captura em RAM volátil (zero disco), injeta notas RAG do aplicativo em foco e mantém parada imediata na tecla <code>Esc</code>.'
      );
    } else if (id === 'coffee_break') {
      mySubZone = 'lounge';
      myMood = 'idle';
      myActivity = 'No Café & Convivência · Disponível';
      myBubble = 'Pausa pro café ☕';
      supSubZone = 'lounge';
      supBubble = 'Bora um espresso!';
      pushSync();
      setStatus(
        'Timeout Automático de Ociosidade (4 min)',
        'Após 4 minutos em <code>idle</code> sem pendências de Safety Gate, os agentes caminham para o <strong>Café & Convivência</strong>.'
      );
    }
  };

  document.querySelectorAll<HTMLButtonElement>('[data-sim]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopAutoTour();
      runScenario(btn.dataset.sim || 'fluig_classify');
    });
  });

  // Auto-Tour loop across scenarios so visitors immediately see the 3D office alive!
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
