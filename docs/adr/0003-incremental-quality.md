# ADR 0003: Evolução compatível e validação isolada

Status: adotada como política de manutenção.

Contexto: software em produção, múltiplos clientes e banco multi-tenant; grandes alterações aumentam risco de regressão.
Decisão: testes de contrato e regressão, alterações pequenas e reversíveis; migrações aditivas e ensaiadas em banco descartável; E2E de autenticação somente em staging explícito. Não usar credencial de produção em teste; preservar RLS.
Consequências: CI e comandos locais devem convergir. Push aprovado só após testes; verificar deploy e prever rollback do código sem apagar registros.
Alternativa rejeitada: refatoração geral e teste direto no ambiente do cliente.
