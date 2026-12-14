export function explainFoxEssError(params: {
  endpoint: string;
  httpStatus?: number;
  errno?: number;
  rawMessage?: string;
}): string {
  const { endpoint, httpStatus, errno, rawMessage } = params;
  const tech = `(${endpoint}, HTTP ${httpStatus ?? "?"}${
    errno !== undefined ? `, errno ${errno}` : ""
  })`;

  if (httpStatus === 401 || errno === 41807 || errno === 41808) {
    return `Chave de API (API Key) da Fox ESS inválida, expirada ou recusada ${tech}. Gere a chave no FoxCloud em Perfil do Usuário → API Management (não use a senha de login) e confira se não há espaços extras.`;
  }
  if (httpStatus === 403 || errno === 41809) {
    return `Acesso negado pela Fox ESS ${tech}. Verifique se a conta tem permissão de Open API / Instalador habilitada no FoxCloud.`;
  }
  if (errno === 40256) {
    return `Assinatura da requisição rejeitada pela Fox ESS ${tech}. Confira se a API Key está correta e se o relógio do servidor está sincronizado.`;
  }
  if (errno === 40257) {
    return `Parâmetros inválidos enviados para a Fox ESS ${tech}${rawMessage ? `: ${rawMessage}` : "."}`;
  }
  if (httpStatus === 429 || errno === 40400) {
    return `Limite de requisições da Fox ESS atingido ${tech}. A FoxCloud limita a frequência e a cota diária (1.440 chamadas/dia); aguarde alguns minutos e tente novamente.`;
  }
  if (errno === 41810) {
    return `Horário do servidor dessincronizado com o FoxCloud ${tech}. Ajuste o relógio (NTP) do servidor.`;
  }
  if (httpStatus !== undefined && httpStatus >= 500) {
    return `Servidor da Fox ESS temporariamente indisponível ${tech}. Tente novamente em alguns minutos.`;
  }
  return `Erro ao comunicar com a Fox ESS ${tech}${rawMessage ? `: ${rawMessage}` : "."}`;
}

export function explainHuaweiError(params: {
  endpoint: string;
  httpStatus?: number;
  failCode?: number;
  rawMessage?: string;
}): string {
  const { endpoint, httpStatus, failCode, rawMessage } = params;
  const tech = `(${endpoint}, HTTP ${httpStatus ?? "?"}${
    failCode !== undefined ? `, failCode ${failCode}` : ""
  })`;

  if (failCode === 305) {
    return `Sessão da Huawei FusionSolar expirou ${tech}. O sistema tentará autenticar novamente na próxima coleta.`;
  }
  if (httpStatus === 429 || failCode === 407) {
    return `Limite de frequência da API Northbound da Huawei atingido ${tech}. Aguarde cerca de 5 minutos antes de consultar novamente.`;
  }
  if (
    httpStatus === 401 ||
    failCode === 20001 ||
    failCode === 20002 ||
    failCode === 20003
  ) {
    return `Credenciais Northbound da Huawei inválidas ou conta sem permissão OpenAPI ${tech}. Verifique o Usuário Northbound, o System Code e o prefixo da URL (ex.: la5.fusionsolar.huawei.com).`;
  }
  if (httpStatus === 403 || failCode === 20004) {
    return `Acesso bloqueado pela Huawei FusionSolar ${tech}. Verifique se o IP está liberado e se a conta Northbound está ativa.`;
  }
  if (httpStatus === 404) {
    return `URL da Huawei FusionSolar não encontrada ${tech}. Confira se o prefixo da URL (ex.: la5, eu5, intl) corresponde ao da sua tela de login.`;
  }
  if (httpStatus !== undefined && httpStatus >= 500) {
    return `Servidor da Huawei FusionSolar temporariamente indisponível ${tech}. Tente novamente em alguns minutos.`;
  }
  return `Erro ao comunicar com a Huawei FusionSolar ${tech}${rawMessage ? `: ${rawMessage}` : "."}`;
}

export function explainFroniusError(params: {
  endpoint: string;
  httpStatus?: number;
  rawMessage?: string;
}): string {
  const { endpoint, httpStatus, rawMessage } = params;
  const tech = `(${endpoint}, HTTP ${httpStatus ?? "?"})`;

  if (httpStatus === 401) {
    return `Credenciais da Fronius Solar.web inválidas ou expiradas ${tech}. Verifique o AccessKeyId e o AccessKeyValue gerados em https://api-mgmt.solarweb.com/ (e usuário/senha Solar.web, se preenchidos) sem espaços extras.`;
  }
  if (httpStatus === 403) {
    return `Acesso negado pela Fronius Solar.web ${tech}. Verifique se sua chave possui permissão ativa na Solar.web Query API (SWQAPI).`;
  }
  if (httpStatus === 404) {
    return `Endpoint ou usina não encontrada na Fronius Solar.web ${tech}. Verifique se a Base URL está configurada como https://api.solarweb.com/swqapi.`;
  }
  if (httpStatus === 429) {
    return `Limite de requisições da Fronius Solar.web atingido ${tech}. Aguarde alguns minutos antes de consultar novamente.`;
  }
  if (httpStatus !== undefined && httpStatus >= 500) {
    return `Servidor da Fronius Solar.web temporariamente indisponível ${tech}. Tente novamente em alguns minutos.`;
  }
  return `Erro ao comunicar com a Fronius Solar.web ${tech}${rawMessage ? `: ${rawMessage}` : "."}`;
}

export function explainIntelbrasError(params: {
  endpoint: string;
  httpStatus?: number;
  rawMessage?: string;
}): string {
  const { endpoint, httpStatus, rawMessage } = params;
  const tech = `(${endpoint}, HTTP ${httpStatus ?? "?"})`;

  if (httpStatus === 401 || httpStatus === 403) {
    return `E-mail ou token "plus" da Intelbras Solar Plus inválido ou expirado ${tech}. Faça login em https://solarplus.intelbras.com.br/, copie o cabeçalho "plus" atualizado e salve novamente na integração.`;
  }
  if (httpStatus === 404) {
    return `Endpoint ou usina não encontrada na Intelbras Solar Plus ${tech}. Verifique se a Base URL está como https://ens-server.intelbras.com.br/api.`;
  }
  if (httpStatus === 429) {
    return `Limite de requisições da Intelbras Solar Plus atingido ${tech}. Aguarde alguns minutos.`;
  }
  if (httpStatus !== undefined && httpStatus >= 500) {
    return `Servidor da Intelbras Solar Plus temporariamente indisponível ${tech}. Tente novamente em alguns minutos.`;
  }
  return `Erro ao comunicar com a Intelbras Solar Plus ${tech}${rawMessage ? `: ${rawMessage}` : "."}`;
}
