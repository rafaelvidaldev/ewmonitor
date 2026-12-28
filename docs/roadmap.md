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


## Registro de implementação — 28/12/2026

- P0 API e autorização: escopo por recurso/empresa, isolamento RLS de vínculos e proteção de egress; teste HTTP sintético e migrações 0010–0012 em PostgreSQL descartável. A aplicação real requer autorização manual, SHA exato com CI aprovada e verificação transacional; não é automática após push.
- P0 coleta: daemon por conta, concorrência controlada e lease com proteção de gravações, watchdog, heartbeat, cobertura por fabricante, origem de timestamps, contrato v2 aditivo, distinção entre null e zero. **Pendente:** host permanente, piloto de sete dias e SLOs medidos por fabricante.
- P1 alertas: evidências recentes e consecutivas, deduplicação, modo geral de geração/envio, histórico preservado e auditoria de mudança. **Pendente:** período sombra e ajuste de limiares a partir de dados reais.
- P1 interfaces: carregamento e seleção robustos, modo Clareza por padrão com 3D opcional, histórico e relatório de 30 dias completos + CSV, estados de ausência e cobertura, saúde por fabricante. **Pendente:** teste em aparelho real, TalkBack/VoiceOver e teste de usabilidade com clientes.
- P1 manutenção: AGENTS, mapa e contratos, ADRs, runbook, Node 22, npm check e CI isolada. Extração incremental de rotas de segurança, scheduler, validação e componentes/hooks; os demais arquivos grandes continuam elegíveis para micro-refatorações verificadas.
- Publicação: verificação de status e SHA de produção, instalação determinística, smoke test API e container CI. **Pendente:** logs/acesso autorizado Vercel, distribuição de build mobile e prova de publicação.
- P2: relatório energético e rendimento específico observado com cobertura; incidentes com estado/dedup. **Pendente:** modelo esperado versus meteorologia com parâmetros da instalação, economia líquida com tarifa/créditos validados, integrações não confirmadas e entrega de relatórios/notificações mediante consentimento. Evitar apresentar estimativas como medições ou afirmar suporte sem fixture real.

Critérios de release e rollback em [runbook](operations/runbook.md). Este registro não equivale a deploy em produção.
