# Contrato de telemetria: significado e compatibilidade

A origem é a resposta do fabricante; `src/domain/types.ts` e `src/domain/adapter.ts` definem o domínio. API atual em `src/http-app.ts` serializa colunas snake_case; `apps/mobile/lib/clareza3d/domain/adapters.ts` adapta o formato do app. Tipos duplicados existentes são dívida técnica; não acrescentar uma interpretação elétrica nova por tela.

| Campo dom./API | Unidade | Significado |
|---|---|---|
| `pvW` / `pv_w` | W | potência ativa fotovoltaica; converter uma vez para kW exibido |
| `loadW` / `load_w` | W | potência ativa medida de consumo |
| `gridW` / `grid_w` | W | intercâmbio medido com a rede; sinal legado varia por fabricante |
| `batteryW` / `battery_w` | W | potência medida da bateria; sinal legado varia por fabricante |
| `batterySoc` / `battery_soc` | % | estado de carga medido |
| `gridVoltageV` / `grid_voltage_v` | V | tensão reportada; não assumir referência de fase |
| `kwp` | kWp | potência de pico instalada |
| `generatedKwh` / `today_kwh` | kWh | energia acumulada gerada (período explícito) |

`null`/ausente = sem dados disponíveis. 0 = leitura válida de valor zero. Não completar campos ausentes com estimativa nem reduzir números inválidos a zero. Trifásico: R/S/T (L1/L2/L3) só com identidade fornecida; informar V fase-neutro/fase-fase quando conhecido, corrente em A; não inventar tensão de terra, corrente neutro, fator de potência, consumo ou fases.

### Sentido dos fluxos

A representação Clareza 3D usa + exportação à rede e + carregamento da bateria. Fronius/Fox ESS legados usam sinais invertidos nessa representação; Huawei usa convenção mapeada conforme API. Intelbras não fornece necessariamente esses dados. Validar no mapper e em fixtures de cada fabricante, sem pressupor que o banco histórico já esteja normalizado. O contrato adicional `telemetry.schemaVersion = 2` projeta +exportação de rede e +carga de bateria para fabricantes com direção conhecida; fabricante/direção não validada retorna qualidade `unverified_direction`. Não altera os valores históricos v1.

### Tempo e qualidade

- Horário de medição (do equipamento/fabricante) e recebimento (coletor) são conceitos separados. Um timestamp de recebimento não prova medição contemporânea; quando indisponível, marcar origem de horário e apresentar incerteza.
- `last_ts` é o horário do último registro, não a hora da consulta HTTP nem garantia de conexão. Exibir idade e indisponibilidade; diferenciar falha do fornecedor, comunicação, atraso e ausência. Atualizar somente com um registro válido; não animar fluxos simulados em falhas.
- Contrato v2 implementado em `src/domain/telemetry-contract.ts`: `measuredAt` nullable, `receivedAt`, `recordedAt`, `timestampSource` (measurement/received/unknown), recordState/measurementState e metrics com value, unit, quality (reported/missing/invalid/unverified_direction). Por compatibilidade os campos v1 permanecem; não atribuir horário de medição ao registro legado sem origem verificável. Qualidade/fase por medição individual e persistência de ambos os timestamps em colunas próprias seguem como evolução compatível.
- O indicador de cobertura informa quantas plantas forneceram dados na janela configurada, não SLA do fabricante. Para métricas diárias usar fuso da planta, não UTC nem fuso do celular.

### Capacidades e estados

Capacidade é configuração/inventário confiável e, quando aplicável, telemetria positiva; ausência ou zero de fluxo não confirmam bateria/medidor/grid zero. `system_type`, `property_type`, `export_mode` representam dimensões distintas. Não mostrar bateria inexistente. Exportação zero deve ser confirmada por configuração ou evidência oficial; leitura de 0 W isolada não confirma.

Teste mínimo: normal, backup, no-grid, noite, offline, indisponível, leitura antiga, timestamp ausente, unidade/sinal diferente, instalação sem medidor/bateria, monofásica/trifásica, zero explícito e payload parcial. Consulte [fabricantes](../providers.md).

### Grandezas por equipamento

O detalhe da usina inclui `deviceElectrical[]`, uma projeção somente leitura das últimas telemetrias por inversor autorizado: `deviceId`, `recordedAt`, `measuredAt`, `receivedAt`, `timestampSource`, `recordState` e `quantities[]`. Cada grandeza informa condutor R/S/T ou par RS/ST/TR, valor, V ou A, tipo e referência de tensão (fase-neutro, fase-fase ou não confirmada). A projeção não expõe os payloads brutos dos equipamentos, não calcula média entre fases e não preenche sinais faltantes. Huawei: campos de tensão já conhecidos a_u/b_u/c_u e ab_u/bc_u/ca_u; Fox ESS e Fronius: somente canais de tensão/corrente com unidade explícita. Corrente de Huawei, neutro e terra permanecem ausentes quando não há medição e contrato confirmados. Não confundir ausência de dado com zero reportado pelo fabricante. Web e equipamento mobile identificam a origem do horário e os registros antigos. Não substitui ensaio elétrico ou validação de referência física da instalação.
