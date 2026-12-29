# Agents Office — Rede de Agentes 3D & Escritório Virtual Compartilhado

> **Site Interativo & Simulador do Sistema (GitHub Pages):** https://renansilvadiefra.github.io/Agents-office/
>
> **Ambiente corporativo 2.5D/3D em tempo real (Three.js + Electron + WebSocket)** onde cada integrante da equipe opera seu próprio agente autônomo personalizável, visualiza o que cada agente está executando ao vivo, colabora por `@menções` e automatiza rotinas críticas com **memória contextual (RAG)**, **controle de tela assistido (Freefall)** e **Safety Gate soberano (`Plan / Commit`)**.

---

## Sumário da Arquitetura

```mermaid
flowchart LR
  subgraph Estacao["Estação Desktop (Electron + Three.js)"]
    UI["Escritório 2.5D & Companheiro 3D"]
    ORCH["Orquestrador Cognitivo & Memória Multi-Turno"]
    RAG["Memória Contextual por App (RAG Notes)"]
    FF["Motor Freefall (Drive / Guide / Background / Dry-Run)"]
    KERNEL["Policy Kernel (Safety Gate SHA-256 + SQLite)"]
    DPAPI["Cofre Criptográfico Windows DPAPI"]
  end

  subgraph Hub["Container Servidor (agy-office-hub)"]
    WS["WebSocket Hub (:4800)"]
    STATE["Estado de Presença, Salas & Chat"]
  end

  subgraph Integracoes["Frentes Operacionais"]
    FLUIG["Sala Exclusiva CRM / Chamados"]
    GWS["Sala Exclusiva Google Workspace (Gmail, Chat, Drive, Sheets)"]
  end

  UI <-->|"Telemetria & @menções"| WS
  WS <--> STATE
  UI --> ORCH
  RAG --> ORCH
  ORCH --> KERNEL
  DPAPI --> KERNEL
  KERNEL --> FF
  KERNEL --> FLUIG
  KERNEL --> GWS
```

---

## Principais Funcionalidades

### 1. Escritório Compartilhado 2.5D em Three.js (`src/renderer/isometricOffice3d.ts`)
- **Diorama Corporativo Iluminado (`PCFSoftShadowMap`):** Piso em parquet de madeira e piso técnico elevado, divisórias acústicas estilo *Crittall*, iluminação solar diagonal e 8 ambientes dedicados:
  1. **Sala Exclusiva Fluig / Chamados:** Estações dedicadas + **TV de 75" ao vivo** renderizando em tempo real as colunas do Kanban (*Para Classificar*, *Em Atendimento* e *Pausados*) e operadores autenticados.
  2. **Sala Exclusiva Google Workspace:** Estações dedicadas com a barra nas 4 cores do Google + **TV de 75" ao vivo** exibindo notificações de *Gmail & Chat*, *Shared Drives*, *Sheets* e *Admin Directory*.
  3. **Bancadas TI:** Ilha open-plan para desenvolvimento e suporte.
  4. **War Room (Sala de Vidro):** Mesa de conferência e tela de arquitetura/incidentes.
  5. **Central NOC:** Console de comando e videowall triplo de monitoramento.
  6. **Data Center:** Racks 42U com lâminas 1U e LEDs de atividade em tempo real.
  7. **Lab Hardware:** Bancada com manta antiestática (ESD), notebooks em reparo e estante de componentes.
  8. **Café & Convivência:** Mesa bistrô, banquetas coloridas e balcão de espresso (destino automático em ociosidade).
- **Bonecos 3D Configurados Reais (`GLTF/GLB`):** Carrega fielmente a classe 3D configurada de cada integrante (*Cavaleiro*, *Mago Arcano*, *Explorador*, *Bárbaro* ou *Guardião Tech*), incluindo armas, escudos, grimórios, capas, tinturas e **auras rúnicas orbitantes**, além de traduzir configurações de agentes pares na rede.
- **Vida Autônoma & Movimentação Automática:** Ao classificar um chamado, responder um e-mail/chat ou liberar pastas no Drive, o boneco **caminha automaticamente até a respectiva sala**, senta na estação correspondente e executa poses contextuais e micro-animações esporádicas.

### 2. Conexão em Rede, Cooperação `@menção` & Transparência de Contas (`office-server/` & `src/core/officeHubClient.ts`)
- **Servidor WebSocket Leve (`agy-office-hub`):** Pronto para deploy em container Docker/LXC (`office-server/docker-compose.yml`).
- **Transparência de Contas:** Cada estação publica apenas o identificador público de suas sessões autenticadas (Fluig e Google Workspace), permitindo auditoria visual na equipe sem jamais transmitir senhas, cookies ou tokens pela rede.
- **Cooperação Segura entre Agentes:** Colegas podem enviar `@agente <tarefa>` no chat da sala; consultas retornam na hora e qualquer mutação gera um cartão local na tela do dono da estação aguardando aprovação humana.

### 3. Orquestrador Cognitivo, Encadeamento & RAG Contextual (`src/core/orchestrator.ts` & `src/core/freefall/appNotes.ts`)
- **Memória de Trabalho Multi-Turno:** Resolve perguntas pendentes de slots entre turnos (ex.: pergunta o protocolo ou e-mail faltante e retoma a intenção original na resposta seguinte).
- **Encadeamento Automático Cross-Skill:** Capaz de inspecionar um chamado, extrair automaticamente o e-mail do solicitante e dezenas de códigos de pastas/obras na descrição, e já montar o plano em lote de liberação no Google Drive.
- **RAG de Notas por Aplicativo (`appNotes`):** Injeta regras e instruções específicas da janela/aplicativo em foco durante consultas visuais em RAM volátil e automações de tela.

### 4. Controle de Tela Freefall & Safety Gate Soberano (`src/core/policyKernel.ts` & `src/core/freefall/`)
- **4 Modos de Operação de Tela:** `Dry-run` (simulação), `Guide` (indicador visual sem clicar), `Background` (atuação sem roubar foco) e `Drive` (execução assistida com parada imediata na tecla `Esc`).
- **Safety Gate Inegociável (`Plan / Commit`):** Proibição estrita de exclusão de arquivos ou ações administrativas sem pré-visualização de diff e aprovação explícita local validada por hash `SHA-256` em journal `SQLite`.
- **Zero Segredos em Texto Puro:** Tokens OAuth, chaves de API Gemini e tokens de sala são cifrados exclusivamente via **Windows DPAPI** (`safeStorage`) e filtrados automaticamente nos logs pelo `redactor.ts`.

---

## Estrutura do Repositório

```text
├── config/
│   └── config.example.v1.json     # Modelo limpo de configuração (sem segredos)
├── office-server/                 # Hub WebSocket em Node.js + Docker para servidor/Proxmox
│   ├── Dockerfile
│   ├── docker-compose.yml
│   └── server.mjs
├── src/
│   ├── core/
│   │   ├── freefall/              # Gramática de tela, ponte Win32, RAG appNotes e Safety Gate
│   │   ├── skills/                # Workers (Fluig CRM, Drives, E-mail, Licenças, NFs, IAM)
│   │   ├── infraServerClient.ts   # Conector HTTP/REST para servidor central
│   │   ├── oauthDpapi.ts          # Cofre criptográfico Windows DPAPI + OAuth PKCE
│   │   ├── officeHubClient.ts     # Cliente WebSocket em tempo real do Escritório 3D
│   │   ├── orchestrator.ts        # Roteador cognitivo, memória multi-turno e encadeamento
│   │   ├── policyKernel.ts        # Kernel determinístico Plan/Commit + auditoria SHA-256
│   │   └── redactor.ts            # Sanitizador automático de credenciais em logs
│   ├── main/                      # Processo principal Electron, IPC e watcher de telemetria
│   ├── preload/                   # Ponte tipada e isolada (contextBridge)
│   ├── renderer/                  # Diorama Three.js 2.5D, Salão de Heróis 3D (.glb) e HUD
│   └── __tests__/                 # Suíte automatizada Vitest (25 testes ponta a ponta)
└── .env.example                   # Variáveis de ambiente de exemplo
```

---

## Como Executar Localmente

### 1. Subir o Servidor do Escritório Compartilhado (Opcional / Docker)
```bash
cd office-server
OFFICE_TOKEN=seu-token-de-equipe docker compose up -d --build
```

### 2. Iniciar o Agente Desktop 3D (Windows)
```powershell
# Instalar dependências
npm.cmd install

# Configurar variáveis locais (ignorado pelo Git)
Copy-Item .env.example .env

# Compilar TypeScript + modelos 3D e validar suíte de testes
npm.cmd run build
npm.cmd test

# Iniciar o agente
npm.cmd start
```

---

## Segurança & Privacidade
- Nunca comite arquivos `.env`, `*.dpapi*`, bancos `*.db` ou `config/config.v1.json`.
- Todas as credenciais permanecem restritas ao cofre criptográfico do usuário local no Windows (`%LOCALAPPDATA%` / `%APPDATA%`).
