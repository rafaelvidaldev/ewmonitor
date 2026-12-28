# ADR 0001: Coleta independente da interface

Status: decisão adotada no código; implantação do daemon em host permanente ainda deve ser verificada.

Contexto: GitHub Actions pode atrasar; aplicativo fechado não é garantia de execução. APIs têm limites, coletor pode durar minutos.
Decisão: worker supervisionado 24/7 com elegibilidade por fornecedor e lease compartilhado; GitHub Actions é contingência. Consultas ao vivo leem registros existentes e não disparam chamadas ilimitadas.
Consequências: medir cobertura/latência, manter controle de concorrência e recuperação. Requer host autorizado e credenciais seguras. Não prometer atualização em segundos por API que não suporta.
Alternativa rejeitada: ciclo dependente de navegador/celular.
