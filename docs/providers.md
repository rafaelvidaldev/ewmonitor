# Matriz de provedores e evidência

Status abaixo descreve o repositório, não garante disponibilidade do fornecedor nem compatibilidade com todo modelo/conta. Consulte o código e as autorizações reais antes de ampliar cadência.

| Provedor | Adapter | Telemetria atual | Evidência e lacunas |
|---|---|---|---|
| Fronius | `fronius.ts`, `fronius.map.ts` | fluxo + histórico conforme Query API | execução real já observada; fixtures normal/backup/offline/diário pendentes |
| Huawei | `huawei.ts`, `huawei.map.ts` | estação, equipamento, KPI conforme Northbound | execução real observada; estados/unidades de modelos híbridos precisam fixtures |
| Fox ESS | `foxess.ts`, `foxess.map.ts` | consulta dispositivo, potência e energia conforme FoxCloud | execução real observada; distinguir recebimento/medição quando timestamp ausente; estados/unidades pendentes |
| Intelbras | `intelbras.ts`, `intelbras.map.ts` | Solar Plus de acordo com API | execução real observada; não assumir bateria/medidor |
| Hoymiles | tipo definido; factory retorna não implementado | planejada, sem adapter | renderização de microinversor não equivale a integração autorizada |

`src/services/provider-factory.ts` é entrada para novo fabricante. `src/services/collection-policy.ts` guarda política de cadência; quotas de API não devem ser extrapoladas sem autorização/evidência. Ver [coleta confiável](collector-reliability.md) e [contrato](contracts/telemetry.md).

## Checklist de integração

1. Confirmar acesso autorizado, endpoints, contrato/unidades, limites, timestamp e estados reais.
2. Fixture anonimizada, com IDs/serial e identificadores de cliente fictícios; limpar credenciais, cookies, coordenadas e dados pessoais. Não buscar dados diretamente em conta de produção para teste sem autorização.
3. Cobrir normal, backup (se aplicável), falha, indisponibilidade, payload parcial, limite e timestamp ausente; aplicar no mapper.
4. Testar política, coleta e contrato de apresentação; marcar função como implementada/testada (simulada ou real) ou planejada por modelo/conta.
5. Não afirmar disponibilidade industrial sem medir continuamente o fornecedor.
