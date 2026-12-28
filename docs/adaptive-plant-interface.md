# Interface adaptativa por usina

A API resolve capacidades a partir do inventário sincronizado, configuração cadastrada e evidência positiva da telemetria. Uma bateria detectada não é escondida por um campo on-grid padrão. SOC/potência zerados, isoladamente, não comprovam bateria. Medidor detectado habilita os campos de consumo/rede; ausência de medidor não equivale a consumo zero, nem prova que toda a energia foi injetada.

Microinversores são identificados por tipo cadastrado, fabricante Hoymiles ou modelo conhecido HMS/HMT do inventário. Bateria e microinversor são capacidades independentes. O cadastro do cliente não propaga o perfil da primeira usina a outras usinas vinculadas.

## Grid zero
O modo de exportação é independente do tipo físico da usina. Não inferir limite de exportação a partir de balanço instantâneo zero, produção noturna, falha ou ausência de medidor. O campo `export_mode` é uma configuração confirmada pelo técnico: `zero_export`, `limited`, `unrestricted` ou desconhecido (NULL).
As APIs atuais de coleta de potência não foram validadas para leitura de configuração de grid zero. A detecção automática desse modo requer um endpoint/documento oficial e teste do payload de configuração por fabricante. O app não altera configurações elétricas do inversor.

Aplicar a migração aditiva `db/migrations/0009_monitor_plant_export_mode.sql` no Neon pelo procedimento existente de migração (`npm run db:migrate`) após verificar o banco alvo e a autorização. Antes da migração as consultas continuam compatíveis e o seletor de configuração fica oculto. Após a migração, o administrador registra o modo por usina no painel; a informação aparece no app e web. Não foi realizada alteração no banco de produção.

## Validação
- Sem bateria/medidor: não renderizar cartões vazios, nem presumir exportação.
- Híbrido: exibir bateria quando evidência confirma; dados ausentes permanecem como traço.
- Microinversor: manter tipo detectado sem supor bateria ou medidor.
- Grid zero confirmado: selo visível sem afirmar que limitação está atuando instantaneamente.
- Usinas múltiplas: preservar configurações individuais ao editar cadastro do cliente.
