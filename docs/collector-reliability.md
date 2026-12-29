# Coleta EWMonitor: operação confiável

## Diagnóstico e arquitetura

- Os logs de produção de 27/12/2026 registraram 4 contas, 121 usinas Fronius em uma conta e uma execução Fronius de aproximadamente 210 s. O limite antigo do Vercel (60 s) e a trava antiga (180 s) eram menores que essa execução. O agendamento GitHub Actions, embora configurado para 5 minutos, apresentou intervalos de várias horas; a própria plataforma documenta que eventos agendados podem atrasar. Não é um relógio industrial.
- A fonte de verdade da interface é a data da leitura (last_ts), não a hora da consulta HTTP. Dados ausentes e atrasados não devem ser convertidos em zero de geração nem classificados como online.
- A execução contínua verifica elegibilidade a cada 30 s, sem sobreposição local. Mantemos as cadências previamente configuradas por fabricante, inclusive a fórmula por quantidade de plantas Fox ESS; a cadência não é uma autorização para exceder cotas contratadas. Depois de falhas, a última tentativa também é considerada; rate limit explícito recebe espera mínima de 15 min.
- Fronius: leituras de potência são disponibilizadas progressivamente em blocos de 12; histórico de inversores coleta janelas sobrepostas de 30 min em ciclos de 15 min, separado da consulta de potência. Não altera cotas por endpoint. A janela manual continua 120 min.
- O modo Acompanhar ao vivo do app consulta uma única usina autorizada a cada 10 s por 60 s, sem forçar chamadas do fabricante. A idade real da leitura permanece visível. Se o fabricante ainda não forneceu dados novos, a interface não simula atualização.

## Operação 24/7

O daemon deve rodar em um host estável sempre ligado, com supervisão/restart (por exemplo Linux com Docker). Não usar o navegador do cliente nem o computador pessoal como única fonte de coleta. GitHub Actions é contingência, não SLA de cinco minutos.

1. No host autorizado, copiar o repositório e configurar DATABASE_URL (Neon) e CREDENTIALS_ENCRYPTION_KEY em .env.local com permissões restritas. Não comitar segredos.
2. Executar `docker compose -f compose.collector.yml up -d --build`.
3. Acompanhar `docker compose -f compose.collector.yml logs -f collector`. Confirmar que a idade das leituras por fábrica e usina atende ao requisito, que não há erros 429 e que o expurgo diário funciona.
4. Manter a trava compartilhada entre daemon, GitHub e HTTP. Validar período de sobreposição e eventual desligamento do coletor anterior. Não instalar outro daemon sem saber onde o existente roda.
5. Para latência em segundos, verificar o suporte oficial de cada modelo a telemetria local (gateway/Modbus/Solar API ou mecanismo push oficialmente documentado) e somente ativar aquisição remota mais rápida quando a cota e a cadência real estiverem confirmadas. O modo nativo Live Data do FusionSolar não implica que a API northbound de terceiros tenha a mesma autorização/cadência.

Referências:
- GitHub, eventos schedule: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
- Huawei, Live Data: https://info.support.huawei.com/DpinfoAppDoc/dggpro/doc/installer/commercial/en/en-us_topic_0000002079486090.html
- Fronius SWQAPI e dados históricos: https://www.fronius.com/en/solar-energy/solar-solutions/energy-management/solarweb-query-api
- Vercel duração: https://vercel.com/docs/functions/configuring-functions/duration

## Próximos critérios de aceitação em produção

Medir por fabricante p50/p95 de intervalo entre leituras novas, tempo por conta, porcentagem de usinas recentes, falhas parciais, 429s, tentativas e horas sem dados. Testar indisponibilidade de fornecedor e Neon, reinício no meio de coleta e recuperação sem duplicação. Confirmar no aplicativo instalado, em uma usina autorizada, que a idade cresce sem novos dados e volta a zero apenas ao receber nova leitura. Os testes unitários não substituem este ensaio com hardware e APIs reais. Um sistema industrial não deve ser declarado infalível; a meta é falhar de forma explícita, recuperar automaticamente e não mostrar dado antigo como novo.


## Correção do watchdog de comunicação (29/12/2026)

A execução das 07h31 BRT registrou 163/163 usinas recentes, quatro integrações sem falhas, 126 alertas abertos e duração total de 253,8 s, embora a conta mais lenta (Fronius) tenha reportado 45,6 s. O watchdog anteriormente selecionava somente timestamp e estados operacionais: uma leitura válida de potência (inclusive 0 W) com estados desconhecidos podia parecer um payload vazio. Também usava o horário do começo da coleta para avaliar registros recebidos durante o próprio ciclo.

O watchdog passa a avaliar as grandezas reais armazenadas, com timestamp limitado ao relógio do banco e avaliação após a consulta. A avaliação elétrica continua exigindo evidência temporal válida; não transformar horário de recepção em horário de medição. Aberturas e encerramentos de comunicação são persistidos em lotes limitados e escopados por empresa, notificando somente transições efetivamente retornadas pelo banco, com as políticas existentes. O envio Expo tem prazo de resposta, sem repetição automática. O resumo registra `phaseTimings.acquisitionMs` e `phaseTimings.watchdogMs` para separar o tempo de aquisição e monitoramento; o daemon registra o watchdog separadamente. A redução de round-trips é verificável em teste; a duração real deve ser medida nas próximas coletas, não presumida.

A cadência do GitHub apresentou intervalos de 6h35 e 6h55. A correção de desempenho não corrige esse atraso de agendamento: o daemon permanente e o ensaio de 7 dias permanecem necessários.
