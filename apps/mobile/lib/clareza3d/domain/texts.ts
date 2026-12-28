import type { PlantSnapshot, PropertyKind, Scenario, ScenarioCopy } from "./types";
import { estimateAutonomyHours, formatKwPtBr } from "./scenario";

export function propertyNoun(property: PropertyKind): string {
  if (property === "solo") return "propriedade";
  if (property === "galpao") return "empresa";
  return "casa";
}

export function propertyUsageLabel(property: PropertyKind): string {
  if (property === "solo") return "Sítio usa";
  if (property === "galpao") return "Empresa usa";
  return "Casa usa";
}

export function propertyShortLabel(property: PropertyKind): string {
  if (property === "solo") return "Sítio";
  if (property === "galpao") return "Empresa";
  return "Casa";
}

export function formatHourHHMM(date: Date): string {
  if (!Number.isFinite(date.getTime()) || date.getTime() <= 0) return "sem leitura";
  const formatter = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return formatter.format(date);
}

function formatSilenceDuration(lastUpdate: Date, now: Date): string {
  const diffMin = Math.max(
    1,
    Math.round((now.getTime() - lastUpdate.getTime()) / 60_000)
  );
  if (diffMin < 60) return `${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return `${days} d`;
}

/**
 * Exact PT-BR scenario copy from INSTRUCOES.md §8.4.
 */
export function buildScenarioCopy(
  scenario: Scenario,
  s: PlantSnapshot,
  options: { now: Date; sunriseLabel?: string }
): ScenarioCopy {
  const imovel = propertyNoun(s.property);
  const rede = formatKwPtBr(s.gridKw);
  const consumo = formatKwPtBr(s.loadKw);
  const soc = s.soc !== null ? String(Math.round(s.soc)) : "—";
  const autonomiaH = estimateAutonomyHours(s);
  const autonomiaTexto =
    autonomiaH !== null
      ? `cerca de ${autonomiaH} ${autonomiaH === 1 ? "hora" : "horas"}`
      : null;
  const hora = formatHourHHMM(s.lastUpdate);
  const nascer = options.sunriseLabel ?? "06:15";

  switch (scenario) {
    case "excedente":
      return {
        scenario,
        tone: "ok",
        title: "Tudo certo",
        subtitle: "Usina gerando acima do consumo.",
        nowSentence:
          s.gridKw !== null
            ? `Sobrando energia: ${rede} estão indo para a rede e viram crédito na sua conta.`
            : `Sua usina está gerando ${formatKwPtBr(s.pvKw)} agora.`,
      };

    case "insuficiente":
      return {
        scenario,
        tone: "ok",
        title: "Tudo certo",
        subtitle: "Usina funcionando normalmente.",
        nowSentence: `O sol não está dando conta agora. A rede completa ${rede}.`,
      };

    case "autoconsumo":
      return {
        scenario,
        tone: "ok",
        title: "Tudo certo",
        subtitle: "Usina funcionando normalmente.",
        nowSentence: `Tudo o que o telhado gera, a ${imovel} está usando na hora.`,
      };

    case "noite":
      return {
        scenario,
        tone: "ok",
        title: "Tudo certo",
        subtitle: "Noite: a geração volta amanhã cedo.",
        nowSentence: `A ${imovel} está usando a energia da rede. O solar volta às ${nascer}.`,
      };

    case "carregando":
      return {
        scenario,
        tone: "ok",
        title: "Carregando a bateria",
        subtitle: "A sobra do solar está guardada para a noite.",
        nowSentence: `A sobra do solar está carregando a bateria (${soc}%). À noite ela devolve essa energia.`,
      };

    case "cheia":
      return {
        scenario,
        tone: "ok",
        title: "Bateria cheia",
        subtitle: "Bateria em 100%.",
        nowSentence: `Bateria cheia. A sobra de ${rede} vai para a rede e vira crédito.`,
      };

    case "descarga":
      return {
        scenario,
        tone: "ok",
        title: "Bateria em uso",
        subtitle: "Usando a energia guardada durante o dia.",
        nowSentence: autonomiaTexto
          ? `A bateria está abastecendo a ${imovel}. Neste ritmo, dura ${autonomiaTexto}.`
          : `A bateria está abastecendo a ${imovel}.`,
      };

    case "elevado":
      return {
        scenario,
        tone: "warn",
        title: "Consumo alto agora",
        subtitle: "Solar, bateria e rede trabalhando juntos.",
        nowSentence: `A ${imovel} está pedindo ${consumo}. Bateria e rede completam o que o sol não dá.`,
      };

    case "queda":
      return {
        scenario,
        tone: "alert",
        title: "Falta de energia na rua",
        subtitle: `Sua ${imovel} segue ligada pelo backup.`,
        nowSentence: `A rede caiu às ${hora}. Bateria ${soc}% e solar mantêm o essencial ligado.`,
      };

    case "backup":
      return {
        scenario,
        tone: "alert",
        title: "Backup ligado",
        subtitle: "Sem rede: a bateria segura o essencial.",
        nowSentence: autonomiaTexto
          ? `Sem rede e sem sol, a bateria (${soc}%) mantém o essencial por ${autonomiaTexto}.`
          : `Sem rede e sem sol, a bateria (${soc}%) mantém o essencial ligado.`,
      };

    case "gridzero":
      return {
        scenario,
        tone: "info",
        title: "Geração limitada",
        subtitle: "Grid zero ativo: sem envio para a rede.",
        nowSentence:
          "O inversor está segurando a geração para não mandar energia para a rede.",
      };

    case "offline":
      return {
        scenario,
        tone: "warn",
        title: s.lastUpdate.getTime() <= 0 ? "Sem dados" : "Dados desatualizados",
        subtitle: s.lastUpdate.getTime() <= 0 ? "Aguardando a primeira leitura válida." : `Último dado recebido há ${formatSilenceDuration(s.lastUpdate, options.now)} (às ${hora}).`,
        nowSentence: "Não há dados atuais para afirmar o estado da usina. A coleta depende da comunicação, do fabricante e do serviço de monitoramento.",
      };

    case "falha":
      return {
        scenario,
        tone: "alert",
        title: "Inversor parado",
        subtitle: `${s.inverterFault?.text ?? "Falha no inversor"}. Já avisamos a equipe.`,
        nowSentence:
          "O inversor parou por segurança. A EnergieWende já recebeu o alerta e vai entrar em contato.",
      };
  }
}
