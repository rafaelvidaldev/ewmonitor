# Arquitetura e limites de responsabilidade

## Fluxo

```mermaid
flowchart TD
    A[APIs de fabricantes] --> B[ProviderAdapter + mappers]
    B --> C[Serviço de coleta + cadência + lease]
    C --> D[(Neon PostgreSQL)]
    C --> E[Regras de alertas e diagnóstico]
    E --> D
    D --> F[API HTTP + autenticação + RLS]
    F --> G[Painel React]
    F --> H[App Expo]
    I[Daemon supervisionado] --> C
    J[GitHub Actions contingência] --> C
    K[Coleta manual autorizada] --> C
```

- **Domínio**: `src/domain/types.ts` e `adapter.ts` definem grandezas/regras de coleta; `alerts/`, `diagnostics/`, `plant-capabilities.ts` são regras testáveis sem rede. Não misturar com UI, HTTP ou SQL.
- **Integração**: adapters e mappers em `src/providers/`; `src/services/provider-factory.ts` constrói o cliente com credenciais descriptografadas. Tratar erro HTTP, limites, formatos e unidades especificamente por fabricante. O mapeamento deve produzir o contrato normalizado; não deixar apresentação recomputar sem necessidade.
- **Serviços**: `src/services/collect.ts` orquestra recuperação de plantas/dispositivos, leituras e histórico, persistência e alertas. `collection-policy.ts` e `collect-lock.ts` controlam cadência/concorrência. `src/jobs/` contém entry points, não regras de domínio.
- **HTTP e banco**: `api/index.ts` e `src/http-app.ts` expõem API; `src/auth.ts` valida JWT e `src/db.ts` aplica contexto RLS. `monitor_app` é role restrita; segredos de provedores exigem caminho de serviço explícito; nunca retornar valores brutos de credenciais ao cliente.
- **Web**: `apps/web/src` é painel técnico e administrativo. Estado da coleta e da consulta à API é distinto. `PlantDetailView`, `CustomersPanel`, `ParamsPanel` e TV atendem responsabilidades diferentes.
- **Mobile**: Expo Router em `apps/mobile/app`; `plant-context.tsx` é acesso compartilhado a plantas; `clareza3d/domain` adapta o snapshot; `theme`, `components`, `screens`, `scene` cuidam da representação. A maquete consome dados, não os inventa.
- **Persistência**: `db/migrations` é a sequência histórica; não reescrever uma migração publicada. Nova alteração deve ser aditiva/compatível e ensaiada do zero e no upgrade aplicável.

## Evolução de módulos

Separar paulatinamente o HTTP em rotas/validação/serviços/repositórios por feature e o coletor em stages testáveis (descoberta, leitura atual, histórico, persistência, alertas). No web, extrair hooks e componentes por tab; mobile mantém regra de cenário fora da tela. Primeiro conjunte testes do comportamento existente. Não impor limites arbitrários de linhas nem realizar big-bang. Contratos públicos devem ter teste de serialização, validação em runtime na fronteira e entrada compartilhada entre clientes, com transição de versões.

Use [contrato de telemetria](contracts/telemetry.md), [matriz de suporte](providers.md), [ADRs](adr/README.md) e [runbook](operations/runbook.md).
