export interface ExplainableAlert {
  type: string;
  severity: "info" | "media" | "alta";
  status: "aberto" | "reconhecido" | "resolvido";
  plant_name?: string | null;
  plant_city?: string | null;
  data?: Record<string, unknown> | null;
}

export interface AlertExplanation {
  title: string;
  summary: string;
  action: string;
  chips: string[];
  affectedPlants?: string[];
}

const COMPARISON_LABELS: Record<string, string> = {
  peers: "outras entradas MPPT do mesmo inversor no mesmo horário",
  history: "histórico da própria entrada em condições parecidas",
  siblings: "inversores irmãos da mesma usina",
  baseline_active_loss: "baseline aprendido de entradas normalmente ativas",
};

function num(v: unknown): number | null {
  const n = Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isFinite(n)
    ? n
    : null;
}

export function explainAlert(alert: ExplainableAlert): AlertExplanation {
  const d = alert.data ?? {};
  const chips: string[] = [];

  switch (alert.type) {
    case "regional_outage": {
      const city = String(d.city ?? alert.plant_city ?? "Região não informada");
      const count = num(d.affectedCount);
      const win = num(d.windowMinutes) ?? 15;
      const names = Array.isArray(d.plantNames)
        ? d.plantNames.map(String).filter(Boolean)
        : [];
      chips.push(`Cidade: ${city}`);
      if (count !== null) chips.push(`${count} usinas afetadas`);
      chips.push(`Janela: ${win} min`);

      return {
        title: `Queda regional — ${city}`,
        summary:
          count !== null
            ? `${count} usinas em ${city} ficaram sem comunicação ou entraram em modo backup (bateria) dentro da mesma janela de ${win} minutos, indicando possível queda de energia da rede elétrica ou de internet na região.`
            : `Múltiplas usinas em ${city} ficaram offline ou em backup simultaneamente.`,
        action:
          "Verifique se há ocorrência na rede de distribuição em " +
          city +
          " antes de acionar manutenção individual em cada usina.",
        chips,
        affectedPlants: names,
      };
    }

    case "string_loss": {
      const dev = String(d.deviceLabel ?? "Inversor");
      const mppt = num(d.mpptIndex);
      const cur = num(d.currentA);
      const volt = num(d.voltageV);
      const cycles = num(d.consecutiveCycles);

      chips.push(dev);
      if (mppt !== null) chips.push(`MPPT / String ${mppt}`);
      if (cur !== null) chips.push(`Corrente: ${cur.toFixed(2)} A`);
      if (volt !== null) chips.push(`Tensão: ${volt.toFixed(0)} V`);

      return {
        title:
          mppt !== null
            ? `Perda de string / MPPT ${mppt}`
            : "Perda de string / MPPT",
        summary:
          `A entrada ${mppt !== null ? `MPPT ${mppt}` : "MPPT"} do inversor ${dev} costuma operar com corrente ativa, mas caiu para ${
            cur !== null ? `${cur.toFixed(2)} A` : "zero"
          }${volt !== null ? ` (tensão ${volt.toFixed(0)} V)` : ""}${
            cycles !== null ? ` por ${cycles} ciclos consecutivos` : ""
          } em horário de sol.`,
        action:
          "Verifique fusível/conector MC4 ou disjuntor CC dessa string. Se essa entrada não tiver painéis ligados (ex.: em paralelo), abra a usina e marque-a como 'Não conectada' para silenciar o alerta.",
        chips,
      };
    }

    case "string_deviation": {
      const dev = String(d.deviceLabel ?? "Inversor");
      const mppt = num(d.mpptIndex);
      const pct = num(d.deviationPct);
      const cur = num(d.currentA);
      const volt = num(d.voltageV);
      const cmp =
        COMPARISON_LABELS[String(d.comparison ?? "")] ??
        "referência esperada da usina";

      chips.push(dev);
      if (mppt !== null) chips.push(`MPPT / String ${mppt}`);
      if (pct !== null) chips.push(`Desvio: -${pct.toFixed(1)}%`);
      if (cur !== null) chips.push(`Corrente: ${cur.toFixed(2)} A`);
      if (volt !== null) chips.push(`Tensão: ${volt.toFixed(0)} V`);

      return {
        title:
          mppt !== null
            ? `Desvio de rendimento no MPPT ${mppt}`
            : "Desvio em entrada MPPT",
        summary:
          `A entrada ${mppt !== null ? `MPPT ${mppt}` : "MPPT"} do inversor ${dev} gerou ${
            pct !== null ? `${pct.toFixed(1)}% abaixo` : "abaixo"
          } do esperado quando comparada com ${cmp}.`,
        action:
          "Avalie sombreamento parcial, sujeira nos módulos, diferença de inclinação/azimute entre águas do telhado ou defeito em módulo/otimizador.",
        chips,
      };
    }

    case "grid_outage": {
      const soc = num(d.batterySoc);
      if (soc !== null) chips.push(`Bateria: ${Math.round(soc)}%`);
      return {
        title: "Sem energia da rede elétrica (Modo Backup)",
        summary:
          soc !== null
            ? `A usina híbrida detectou falta de energia da rede elétrica em leituras consecutivas e assumiu a casa na bateria (${Math.round(soc)}%).`
            : "A usina híbrida detectou falta de energia da rede elétrica e entrou em modo backup.",
        action:
          "O cliente já recebeu aviso push no aplicativo. Quando a energia da rede elétrica voltar, o alerta será resolvido automaticamente.",
        chips,
      };
    }

    case "low_battery_backup": {
      const soc = num(d.batterySoc);
      if (soc !== null) chips.push(`Bateria: ${Math.round(soc)}%`);
      return {
        title: "Bateria baixa durante o backup",
        summary:
          soc !== null
            ? `A usina está operando sem energia da rede elétrica e a carga da bateria caiu para ${Math.round(soc)}%, abaixo do limite seguro configurado.`
            : "A bateria atingiu nível crítico enquanto a casa está sem energia da rede elétrica.",
        action:
          "Oriente o cliente a desligar cargas pesadas até o retorno da energia da rede elétrica ou geração solar.",
        chips,
      };
    }

    case "no_communication": {
      const mins = num(d.silenceMinutes);
      if (mins !== null) chips.push(`Sem dados há ${Math.round(mins)} min`);
      return {
        title: "Usina sem comunicação",
        summary:
          mins !== null
            ? `O inversor não envia novas leituras há ${Math.round(mins)} minutos dentro do horário comercial/solar.`
            : "O inversor parou de enviar telemetria durante o horário de operação.",
        action:
          "Verifique se o Wi-Fi/internet do cliente caiu, se o dongle/Datamanager perdeu conexão ou se houve queda de energia no local.",
        chips,
      };
    }

    case "inverter_fault": {
      return {
        title: "Falha reportada pelo inversor",
        summary:
          "O inversor entrou em estado de falha (fault) reportado pela API do fabricante.",
        action:
          "Abra o detalhe da usina para verificar tensão de rede, temperatura e código do inversor; entre em contato com o cliente para inspeção.",
        chips,
      };
    }

    case "zero_generation": {
      return {
        title: "Geração zero em horário de sol",
        summary:
          "A usina está online comunicando normalmente, mas registrou potência solar igual a 0 W em leituras consecutivas entre 09:00 e 16:00.",
        action:
          "Verifique se a chave CC/disjuntor do inversor foi desligada ou se houve atuação de proteção no quadro CA/CC.",
        chips,
      };
    }

    default:
      return {
        title: alert.type,
        summary: "Ocorrência registrada pelo monitoramento automático.",
        action: "Abra os detalhes da usina para inspecionar as leituras recentes.",
        chips,
      };
  }
}
