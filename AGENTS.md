# Orientação para manutenção do EWMonitor

1. Leia o README, docs/architecture.md e o contrato ou ADR relevante antes de alterar código. Identifique a origem do dado, transformação, interface e teste correspondente. Leia apenas os módulos necessários; não é preciso carregar o bundle 3D gerado.
2. Preserve a integridade elétrica: ausência de leitura não é zero; não deduza grid zero a partir de exportação zero; só informe entidades/medições confirmadas; diferencie tempo de medição e recebimento. Consulte docs/contracts/telemetry.md e docs/providers.md.
3. Preserve segurança multi-tenant e compatibilidade com versões instaladas. Nunca inclua segredo, dados de cliente, payload identificável ou token em commits, logs de CI ou fixtures. Não execute testes, enumerações, migrações, purgas, criação de usuário ou coleta experimental no ambiente de produção. Use mocks/fixtures anônimas e banco descartável.
4. Faça modificações incrementais por responsabilidade, com teste de regressão antes de refatorar. Não reescreva todo o sistema ou reformate arquivos não relacionados. Registre mudanças de contrato, decisões e operação na documentação pertinente; não duplique a documentação existente.
5. Para a cena 3D edite a fonte `apps/mobile/lib/clareza3d/scene/three-scene-source.ts` e execute `npm run build:mobile:bundle`; nunca edite manualmente `three-scene-bundle.generated.ts`.
6. Antes de concluir, instale dependências com lockfiles e rode `npm run check` e testes específicos; mudanças SQL/RLS exigem a suíte isolada. Use Node 22. Não declare teste aprovado se não executou.
7. Quando Rafael autorizar implementação, finalize os testes, faça commit e push imediatamente para main, sem force push. Se a main avançou, integre as mudanças com cuidado, reexecute as validações afetadas e não sobrescreva trabalho alheio. Não publique ou altere infraestrutura separadamente sem autorização. Confira GitHub Actions e estado do deploy; push não significa deploy.
8. Se houver falha ou bloqueio, informe evidência, risco residual e próximo passo. Não ignore falhas de CI nem invente estado de coleta. Preserve logs de falha e dados anteriores com idade explícita.

Mapa das decisões: docs/adr/README.md. Critérios de aceite e prioridades: docs/roadmap.md. Rotinas operacionais e limites dos testes: docs/operations/runbook.md.
