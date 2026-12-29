# AGY Office Hub (Servidor WebSocket para Proxmox)

Hub WebSocket leve em Node.js + Docker para o **Escritório Virtual 2.5D** do AGY Dot. Permite sincronizar presença, zonas do escritório (Mesa, War Room, Rack, Café) e recados em tempo real entre os 4 PCs da equipe de TI/Infra.

## 1. Deploy no Proxmox (LXC ou VM com Docker)

Copie a pasta `office-server/` para a VM ou container LXC com Docker instalado (por exemplo, `/opt/agy-office-hub`):

```bash
cd /opt/agy-office-hub
docker compose up -d --build
```

> **Dica:** para alterar o token da sala, edite `OFFICE_TOKEN` no arquivo `docker-compose.yml` antes de subir o container. Os dados (membros e últimas 40 mensagens) ficam persistidos em `./data/office-state.json`.

## 2. Validar se o servidor está ativo

Verifique o endpoint de healthcheck na máquina do Proxmox ou de qualquer PC da rede interna:

```bash
curl http://<IP-DO-PROXMOX>:4800/health
```

Resposta esperada:

```json
{"ok":true,"onlineCount":0,"totalMembers":0,"uptimeSec":12}
```

Certifique-se de que a porta **TCP 4800** está liberada no firewall da VM/LXC e da rede interna.

## 3. Conectar os 4 PCs da equipe

Em cada máquina com o **AGY Dot** aberto:

1. Abra a aba **🏢 Escritório**.
2. Clique em **⚙️ Servidor**.
3. Preencha os campos:
   - **Servidor WebSocket:** `ws://<IP-DO-PROXMOX>:4800`
   - **Token da sala:** valor definido na variável de ambiente `OFFICE_TOKEN`
   - **Nome:** nome do integrante
   - **Cargo:** `Gerente TI`, `Analista Infra`, `Analista Suporte` ou `Estagiário`
4. Clique em **Conectar**.

## Comandos úteis

```bash
# Ver logs em tempo real
docker compose logs -f agy-office-hub

# Reiniciar serviço
docker compose restart

# Parar serviço
docker compose down
```
