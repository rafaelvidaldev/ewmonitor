# ADR 0002: Telemetria honesta e interface adaptativa

Status: regras adotadas; unificação versionada de contrato e timestamp em evolução.

Contexto: fabricantes retornam formatos, unidades, sinais e relógios diferentes. Zero e ausência de dados significam coisas distintas.
Decisão: preservar origem do dado, normalizar em fronteira testada, mostrar leitura antiga com timestamp/idade e capacidades confirmadas. Não inferir grid zero de fluxo nulo. Horário de recebimento não é medição.
Consequências: campos nullable, fixtures por fabricante, compatibilidade com app instalado e eventual migração explícita de histórico.
Alternativa rejeitada: preencher no cliente com zeros/estimativas e adivinhar topologia.
