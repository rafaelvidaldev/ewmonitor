# EWMonitor | EnergieWende

Monitoramento multi-fabricante de usinas fotovoltaicas. Backend TypeScript/Node + PostgreSQL (Neon); painel React/Vite; app React Native/Expo. A aplicação instalada não é responsável pela coleta.

## Primeiros passos (sem credencial de produção)

Requisitos: Node 22 (mesma versão principal da CI), npm, Git. Para ensaiar migrações/RLS: PostgreSQL descartável.

```sh
npm ci
npm ci --prefix apps/web
npm ci --prefix apps/mobile --legacy-peer-deps
npm run check
```

- Backend de desenvolvimento: copie `.env.example` para `.env.local` e configure um banco e Neon Auth **de desenvolvimento**, depois `npm run dev`.
- Painel: `npm run dev --prefix apps/web`; configure `VITE_API_URL` para a API de desenvolvimento.
- App: `npm start --prefix apps/mobile`; configure `EXPO_PUBLIC_API_URL` para a API de desenvolvimento. Não faça testes de integração na API padrão de produção.
- O modo de operação 24/7 usa `npm run job:daemon` em host permanente; veja o runbook. Não execute coletas reais em ambiente de cliente durante desenvolvimento.
- Banco isolado: `npm run check:db:isolated` com `EW_TEST_DATABASE_URL` definido conforme [runbook](docs/operations/runbook.md). Não usa DATABASE_URL de produção.

## Onde começar uma alteração

| Necessidade | Local |
|---|---|
| Endpoints, autenticação, autorização | `src/http-app.ts`, `src/auth.ts`, `src/db.ts` |
| Regras determinísticas | `src/domain/`, testes ao lado em `__tests__/` |
| Integrações | `src/providers/`, `src/services/provider-factory.ts`, `fixtures/` |
| Coleta e execução | `src/jobs/`, `src/services/collect*.ts`, `.github/workflows/collect.yml` |
| Painel administrativo | `apps/web/src/MonitoramentoModule.tsx` e componentes |
| App do cliente | `apps/mobile/app/`, `apps/mobile/lib/plant-context.tsx`, `apps/mobile/lib/clareza3d/` |
| Schema SQL, RLS e migrações | `db/migrations/`, `db/tests/` |

## Documentação vigente

- [AGENTS.md](AGENTS.md): regras para manutenção humana e por IA.
- [Arquitetura](docs/architecture.md) e [contratos de telemetria](docs/contracts/telemetry.md).
- [Matriz dos fabricantes](docs/providers.md) e [decisões (ADRs)](docs/adr/README.md).
- [Runbook](docs/operations/runbook.md), [coleta confiável](docs/collector-reliability.md).
- [Plano e critérios de evolução](docs/roadmap.md) e [versões/publicação](docs/versions.md).
- [Interface adaptativa](docs/adaptive-plant-interface.md), [qualidade móvel](docs/mobile-monitoring-quality.md), [Clareza 3D](docs/visual-clareza-3d/INSTRUCOES.md) (guia visual; o PLANO deste diretório é histórico).

O código e os contratos testados prevalecem sobre documentação histórica. Resultados sintéticos e testes locais não comprovam funcionamento de APIs reais nem publicação em produção.
