# Roadmap de engenharia e aceite

Prioridades: P0 confiabilidade/produção, P1 manutenção/experiência, P2 evolução. Status aqui é planejamento verificável; não representa deploy nem conclusão de trabalho de outros agentes. Atualizar com links para PRs, testes e evidência após entrega.

| Prioridade | Entrega | Aceite |
|---|---|---|
| P0 | Coleta supervisionada, independente de app; cadência por fornecedor | Monitorar ciclos sem UI aberta; medir p50/p95 de atraso, heartbeat e recuperação com quotas respeitadas; observar coleta real por fabricante |
| P0 | Timestamp/qualidade e sinais/unidades | Ausência vs zero, leitura antiga, recebido vs medido, valores e fases validados; API compatível e testes de contrato |
| P0 | Publicação e segurança | CI aprovada, deploy realmente confirmado; RLS/segredos protegidos, staging independente, rollback documentado |
| P1 | Alertas e diagnóstico | Reduzir falsos alertas; deduplicação/histerese e modo de testes sem apagar histórico, preferências documentadas |
| P1 | UI mobile-first e acessibilidade | 320 px sem rolagem lateral, teclado/foco/contraste e movimento reduzido, sem equipamentos inexistentes; estados loading/parcial/offline; testes com fixtures, aparelho real |
| P1 | Base de conhecimento e checks | Pessoa ou IA localiza entrada/regra/teste em poucos minutos; Node 22 e comandos CI equivalentes; não tocar produção em teste; fixtures reais anônimas e testes pendentes |
| P2 | Modularização progressiva | Extrair responsabilidades de rotas/serviços/repositórios e componentes com testes de regressão. Evitar reescrita integral; preservar API e histórico |
| P2 | Novas capacidades e análise proativa | Cada fabricante/modelo e métrica suportados confirmados; relatórios/estimativas claramente identificados; validar valor para cliente |

Os documentos de Clareza 3D antigos são referência de criação, não lista de status atual. [Matriz](providers.md), [contratos](contracts/telemetry.md) e [runbook](operations/runbook.md) detalham critérios.
