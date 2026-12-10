# Fixtures — Fox ESS (FoxCloud Open API)

Coloque aqui as **respostas JSON reais** capturadas da Open API do FoxCloud (`https://www.foxesscloud.com/op/v0/...`) para validar o mapeador em `src/providers/foxess.map.ts`.

> **Importante:** nunca inclua o `token` (API key) ou headers de assinatura nas fixtures commitadas.

## Arquivos esperados

1. `devices.json` — resposta real de `POST /op/v0/device/list` (`{ "currentPage": 1, "pageSize": 100 }`).
2. `normal.json` — resposta real de `POST /op/v0/device/real/query` (`{ "sn": "<SN>", "variables": [] }`) em operação normal (rede Celesc ligada).
3. `backup.json` — resposta real de `POST /op/v0/device/real/query` com o **disjuntor da rede desligado** em uma usina híbrida (modo backup / EPS).
4. `offline.json` — resposta real de `POST /op/v0/device/real/query` (e/ou `device/list`) quando o inversor está offline.
5. `fault.json` — resposta real de `POST /op/v0/device/real/query` quando o inversor está em falha.
6. `daily.json` — resposta real de `POST /op/v0/device/report/query` (`dimension: "day"`).

## O que precisamos confirmar nas fixtures
- Valor exato retornado em `runningState` (e/ou `workMode`, `epsPower`, `RVolt`) quando o disjuntor da rede está desligado (modo backup/EPS) nos modelos Fox ESS da EnergieWende.
- Unidades exatas retornadas (`kW` vs `W`) para `pvPower`, `loadsPower`, `gridConsumptionPower`, `feedinPower`, `batChargePower`, `batDischargePower`.

Assim que os arquivos acima estiverem nesta pasta, os testes pendentes (`it.todo`) em `src/providers/__tests__/foxess.test.ts` podem ser ativados.
