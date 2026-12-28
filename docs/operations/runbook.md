# Runbook de operação

## Ambiente e comandos seguros

Use Node 22; `npm ci`, `npm ci --prefix apps/web`, `npm ci --prefix apps/mobile --legacy-peer-deps`, `npm run check`. Este check executa builds, Vitest, typecheck, verificação do bundle gerado e testes de scripts/DB com mocks, sem contato com produção.

Teste de migrações/RLS: use PostgreSQL descartável em localhost, banco **ewmonitor_test**, ex.:

```sh
docker run --rm --name ewmonitor-test-db -e POSTGRES_PASSWORD=local-test-only -e POSTGRES_DB=ewmonitor_test -p 127.0.0.1:55432:5432 -d postgres:16
EW_TEST_DATABASE_URL=postgresql://postgres:local-test-only@127.0.0.1:55432/ewmonitor_test npm run check:db:isolated
docker stop ewmonitor-test-db
```

O runner exige URL de teste exclusiva, rejeita host remoto, verifica banco e cria identidade simulada mínima para ensaiar migrations e RLS. Aplica todas as migrations duas vezes para verificar o ledger/idempotência do runner e testa autorização/isolamento; não reproduz a autenticação Neon real. O banco deve estar vazio de usuários e tenants. `npm run db:test:rls` usa o mesmo guard, mas pressupõe migrations já aplicadas. Evite chamar entry point interno diretamente; sem guard, ele lê configuração normal.

E2E de autenticação (`npm run test:e2e`): requer build e staging aprovado/dedicado, variáveis `EW_TEST_DATABASE_URL`, `EW_TEST_NEON_AUTH_BASE_URL`, `EW_TEST_NEON_AUTH_JWKS_URL` e confirmação explícita `EW_TEST_CONFIRM_STAGING=EW_MONITOR_ISOLATED_STAGING`. Não reutilizar credenciais/env de produção, criar usuário real somente no staging. O runner bloqueia coincidência de hosts com DATABASE_URL/Neon Auth de ambiente local configurado, mas não prova automaticamente que um host desconhecido é staging. Operador tem de conferir alvo e autorização. Não chamar entry point interno por engano; não publicar secrets em logs.

Migrações reais `npm run db:migrate`: operação separada, exige confirmação explícita `EW_CONFIRM_MIGRATION=EW_MONITOR_AUTHORIZED_MIGRATION` e credentials/operação autorizadas; valide backup/restore, compatibilidade e host antes. Migração não deve ser executada no pipeline de qualidade. Purgas e `job:collect`/daemon são operações reais, não testes: só em ambiente autorizado.

## Coleta 24/7 e diagnóstico

Siga [operação 24/7](../collector-reliability.md). Host com Docker reiniciável, `.env.local` protegida, logs com informações agregadas (sem raw/secret/PII). Confirme processo ativo e timestamps antes de ligar outro coletor. A lease é compartilhada por caminhos de execução.
- Saúde HTTP 200 não prova telemetria atual.
- Verificar última tentativa, sucesso, idade da leitura por planta e por fabricante, quantidade esperada/recebida, erro parcial e cotas.
- A rotina GitHub de auditoria (`db/collector-health.cjs`) é somente leitura e publica agregados. Verifique logs, não extraia segredos/nomes.
- Em falhas, manter última leitura válida com idade; não reportar falso zero ou online. Respeitar cooldown/429; não repetir força de coleta por cada cliente.
- Após recuperação, validar dados reais no app/painel, não apenas sucesso de CI. A retenção de 90 dias exige confirmação de execução; não executar expurgo experimental.

## Release e rollback

1. Validar build/testes e compatibilidade com versões instaladas; testar em staging.
2. Publicar alterações autorizadas no Git, verificar CI e deploy; registrar versão/SHA e data.
3. Se deploy falhar, verificar log autorizado da Vercel; mantenha versão anterior, corrija sem expor tokens. Não afirmar publicação só porque houve push.
4. Em regressão, desativar feature flag ou reverter commit de código (sem force); não reverter SQL destrutivamente. Recuperar banco apenas com backup, autorização e impacto avaliado.
5. Validar saúde, indicadores da coleta e estados no cliente. Mobile depende de build EAS/loja e revisão própria.


## Implantar o coletor permanente (host autorizado)

Pré-requisitos: Linux ou host Docker permanente, Docker Compose v2, conexão HTTPS aos fabricantes e ao Neon, acesso administrativo autorizado. Não copiar credenciais para Git, imagem Docker ou CI de testes. Use uma conta de execução dedicada e `.env.local` com permissão 0600, variáveis do coletor existentes e dados autorizados. Não use o computador de desenvolvimento ou sessão de navegador como relógio de produção.

```sh
git pull --ff-only origin main
export EWMONITOR_BUILD_SHA="$(git rev-parse HEAD)"
docker compose -f compose.collector.yml config --quiet
docker compose -f compose.collector.yml up -d --build
docker compose -f compose.collector.yml ps
docker compose -f compose.collector.yml logs --since=15m --tail=200 collector
```

Container sem root, filesystem somente leitura, heartbeat atômico em tmpfs e rotação de log. O healthcheck mede liveness do processo; saúde dos fabricantes exige o relatório de cobertura. A política Docker reinicia o processo após saída/crash (status unhealthy por si só não reinicia processos; configure watchdog operacional do host). Não iniciar múltiplos serviços sem necessidade: a lease compartilhada impede competição, e cada conta tem fila separada no daemon. Cron GitHub é contingência, não garantia de cadência. Não alterar quota de fabricante nem usar coleta forçada para animar o app.

O workflow manual de migrações de segurança executa exclusivamente 0010–0012, após autorização explícita do operador (checkbox e SHA exato da main com CI aprovada), com preflight agregado e verificação transacional. Push não aplica estas migrações à produção. Vínculos inconsistentes são preservados, mas não autorizam acesso; duplicatas regionais ficam no histórico marcadas resolvidas. Se a migração falhar, parar e revisar log sem publicar uma versão incompatível. Não rodar toda a pasta de migrações automaticamente no banco do coletor.

O workflow de publicação só confirma Vercel success quando /health retorna o SHA esperado e a página de produção responde. Falha de publicação exige log autorizado; não significa falha do teste local.

### Configuração Vercel (web e API no mesmo projeto)

O projeto precisa usar a raiz do repositório, pois `api/index.ts`, `package.json` e `vercel.json` estão nela; a interface está em `apps/web`. No painel Vercel, em Settings > Build and Deployment:

- Root Directory: deixar vazio (raiz do repositório), **não** `apps/web`.
- Framework Preset: Other. O `vercel.json` versionado define a configuração de build; não manter overrides divergentes.
- Install Command: `npm ci`.
- Build Command: `npm run build:web` (instala e compila o frontend a partir da raiz).
- Output Directory: `apps/web/dist`.
- Node.js: 22.x. Não alterar variáveis de ambiente ou segredos ao corrigir o build.

Se o log disser `Missing script: "build:web"`, confirme primeiro Root Directory e o SHA do checkout. Não adicione um alias no package do frontend para mascarar a raiz errada: a API precisa ser incluída. Após salvar os ajustes, faça um novo deploy da main, preferencialmente sem cache de build na primeira tentativa. Confirme a implantação pelo workflow de publicação e pelo SHA retornado por /health. Depois valide a aba Parâmetros (Modo de testes e Alertas da empresa, este último disponível para administrador), a lista de usinas e o detalhe responsivo. A publicação não autoriza executar novas migrações.
