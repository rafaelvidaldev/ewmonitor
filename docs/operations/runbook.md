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
