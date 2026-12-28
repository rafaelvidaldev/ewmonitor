# Versões, compatibilidade e publicação

Versões são de componentes diferentes:
- Backend e painel: `package.json` e `apps/web/package.json` (0.1.0 no início desta revisão).
- App mobile: `apps/mobile/package.json` e `apps/mobile/app.config.ts` (1.0.0 no início desta revisão); build EAS/lojas tem seu próprio ciclo.
- Schema: ledger `monitor.schema_migrations`; cada migração nova tem número sequencial, não reescrever histórico aplicado.
- Código efetivamente entregue: SHA imutável do commit; GitHub main, Vercel e app instalado podem estar em versões diferentes.

Para cada release, registre data, SHA, versões alteradas, migrações, resultado CI, URL/status de deploy, build mobile (se aplicável) e rollback. Não inventar versão implantada. Incrementar versão quando houver release formal, nunca apenas para contornar deploy. Mudanças de contrato devem manter leitores antigos ou transição explicitamente versionada. Sempre diferenciar "na main", "publicado na web/API" e "app distribuído".

Node 22 é runtime de referência dos workflows e Dockerfile.collector; usar lockfiles com npm ci. Bundles gerados precisam corresponder ao código fonte e versão fixada do esbuild. EAS/lojas exigem validação/publicação separada.
