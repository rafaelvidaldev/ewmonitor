import type { AlertAction } from "../types.js";

export interface NotificationMessage {
  title: string;
  body: string;
}

export interface MessageContext {
  plantName?: string;
  city?: string;
}

function formatSoc(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return `${Math.round(value)}%`;
  }
  return null;
}

export function formatAlertMessage(
  action: AlertAction,
  ctx: MessageContext = {}
): NotificationMessage {
  const plantLabel = ctx.plantName ?? "sua usina";
  const cityLabel =
    ctx.city ??
    action.city ??
    (typeof action.data.city === "string" ? action.data.city : "a região");

  if (action.kind === "open") {
    switch (action.type) {
      case "grid_outage": {
        const soc = formatSoc(action.data.batterySoc);
        return {
          title: "Sem energia da rede elétrica",
          body: soc
            ? `Sem energia da rede elétrica. Sua casa está na bateria (${soc}).`
            : "Sem energia da rede elétrica. Sua casa está na bateria.",
        };
      }
      case "low_battery_backup": {
        const soc = formatSoc(action.data.batterySoc);
        return {
          title: "Bateria baixa no backup",
          body: soc
            ? `Bateria baixa (${soc}) sem energia da rede elétrica. Economize energia.`
            : "Bateria baixa sem energia da rede elétrica. Economize energia.",
        };
      }
      case "no_communication": {
        const mins =
          typeof action.data.silenceMinutes === "number"
            ? `${action.data.silenceMinutes} min`
            : "mais de 30 min";
        return {
          title: "Usina sem comunicação",
          body: `Não recebemos dados recentes de ${plantLabel} há ${mins}. A causa ainda não foi confirmada; pode ser comunicação, fabricante ou equipamento.`,
        };
      }
      case "inverter_fault":
        return {
          title: "Falha no inversor",
          body: `Detectamos uma falha no inversor de ${plantLabel}. A equipe da EnergieWende foi avisada.`,
        };
      case "zero_generation":
        return {
          title: "Sem geração solar",
          body: `${plantLabel} está sem gerar energia solar no horário de sol.`,
        };
      case "regional_outage": {
        const count =
          typeof action.data.affectedCount === "number"
            ? action.data.affectedCount
            : 3;
        const win =
          typeof action.data.windowMinutes === "number"
            ? action.data.windowMinutes
            : 15;
        return {
          title: `Queda regional em ${cityLabel}`,
          body: `${count} usinas em ${cityLabel} indicaram interrupção da rede elétrica nos últimos ${win} min. A causa regional ainda precisa de confirmação.`,
        };
      }
      case "string_loss": {
        const mppt = action.data.mpptIndex ?? "?";
        const inv = action.data.deviceLabel ?? "inversor";
        return {
          title: `Perda de string/MPPT ${mppt}`,
          body: `${plantLabel} (${inv}): entrada MPPT ${mppt} ficou sem corrente em horário de sol.`,
        };
      }
      case "string_deviation": {
        const mppt = action.data.mpptIndex ?? "?";
        const devPct =
          typeof action.data.deviationPct === "number"
            ? `${Math.round(action.data.deviationPct)}%`
            : "";
        return {
          title: `Desvio na entrada MPPT ${mppt}`,
          body: `${plantLabel}: entrada MPPT ${mppt} está ${devPct} abaixo do esperado.`,
        };
      }
    }
  }

  // Resolution / recovery messages
  switch (action.type) {
    case "grid_outage":
      return {
        title: "Fornecimento da rede restabelecido",
        body: `O fornecimento da rede foi restabelecido em ${plantLabel}.`,
      };
    case "low_battery_backup":
      return {
        title: "Bateria normalizada",
        body: `O nível de bateria de ${plantLabel} voltou ao normal.`,
      };
    case "no_communication":
      return {
        title: "Comunicação restabelecida",
        body: `${plantLabel} voltou a enviar dados normalmente.`,
      };
    case "inverter_fault":
      return {
        title: "Inversor normalizado",
        body: `O inversor de ${plantLabel} voltou a operar normalmente.`,
      };
    case "zero_generation":
      return {
        title: "Geração solar retomada",
        body: `${plantLabel} voltou a gerar energia solar.`,
      };
    case "regional_outage":
      return {
        title: `Queda regional normalizada (${cityLabel})`,
        body: `Novas medições indicam que a ocorrência regional em ${cityLabel} deixou de atingir o limiar configurado.`,
      };
    case "string_loss":
    case "string_deviation":
      return {
        title: "Entrada MPPT normalizada",
        body: `${plantLabel}: a entrada MPPT ${action.data.mpptIndex ?? ""} voltou ao normal.`,
      };
  }
}
