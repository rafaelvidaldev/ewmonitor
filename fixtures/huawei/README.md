# Fixtures — Huawei FusionSolar (Northbound API)

Coloque aqui as **respostas JSON reais** capturadas da API Northbound do FusionSolar (`https://<prefixo>.fusionsolar.huawei.com/thirdData/`) para validar o mapeador em `src/providers/huawei.map.ts`.

> **Importante:** remova/anonimize credenciais (`userName`, `systemCode`, `xsrf-token`, cookies) e dados sensíveis de clientes antes de fazer commit das fixtures.

## Arquivos esperados

1. `stations.json` — resposta real de `POST /thirdData/stations` (`{ "pageNo": 1, "pageSize": 100 }`).
2. `normal.json` — resposta real de `POST /thirdData/getStationRealKpi` e/ou `POST /thirdData/getDevRealKpi` com a usina operando normalmente (rede Celesc ligada, gerando).
3. `backup.json` — resposta real com o **disjuntor da rede desligado** em uma usina híbrida (operando em modo backup / bateria).
4. `offline.json` — resposta real de uma usina/inversor desconectado (sem comunicação).
5. `fault.json` — resposta real de uma usina/inversor em estado de falha/alarme.
6. `daily.json` — resposta real de `POST /thirdData/getKpiStationDay` para um dia completo.

## O que precisamos confirmar nas fixtures
- Chaves exatas de `dataItemMap` em `getDevRealKpi` para os modelos híbridos instalados pela EnergieWende (ex.: `inverter_state`, `run_state`, `battery_soc`, `ab_u`/`a_u`, `active_power`, `ch_discharge_power`).
- Código numérico exato de `inverter_state` / `run_state` quando o disjuntor da rede está desligado (modo backup / off-grid) e em falha.

Assim que os arquivos acima estiverem nesta pasta, os testes pendentes (`it.todo`) em `src/providers/__tests__/huawei.test.ts` podem ser ativados.
