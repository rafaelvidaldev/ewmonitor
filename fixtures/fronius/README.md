# Fixtures — Fronius Solar.web (SWQAPI)

Coloque aqui as **respostas JSON reais** capturadas da Fronius Solar.web Query API (`https://api.solarweb.com/swqapi`, chaves geradas em `https://api-mgmt.solarweb.com/`) para validar o mapeador em `src/providers/fronius.map.ts`.

> **Importante:** nunca inclua `AccessKeyId`, `AccessKeyValue`, `jwtToken` ou senha nas fixtures commitadas.

## Arquivos esperados

1. `pvsystems.json` — resposta real de `GET /pvsystems?offset=0&limit=100`.
2. `devices.json` — resposta real de `GET /pvsystems/{pvSystemId}/devices`.
3. `normal.json` — resposta real de `GET /pvsystems/{pvSystemId}/flowdata` em operação normal.
4. `backup.json` — resposta real de `GET /pvsystems/{pvSystemId}/flowdata` com disjuntor da rede desligado (ex.: GEN24 Plus em modo backup/PV Point).
5. `offline.json` — resposta real com `status.isOnline: false`.
6. `daily.json` — resposta real de `GET /pvsystems/{pvSystemId}/aggrdata?from=YYYY-MM-DD&to=YYYY-MM-DD`.
