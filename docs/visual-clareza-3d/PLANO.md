# Plano de Implementação — Visual "Clareza 3D" (Fase 0)

Este documento registra o reconhecimento técnico do aplicativo EnergieWende (`apps/mobile`) e define a arquitetura para implementar o visual **Clareza 3D** na branch `design/clareza-3d`, sem quebrar nenhuma funcionalidade 2D existente.

---

## 1. Stack encontrado no repositório

### App Mobile (`apps/mobile`)
- **Framework:** Expo SDK **58** (`expo ^58.1.2`), React Native **0.88.2**, React **19.3.0**, TypeScript **6.0**
- **Navegação:** `expo-router ~58.0.35` (file-based routing: `app/_layout.tsx`, `app/login.tsx`, `app/(tabs)/_layout.tsx`)
- **Estado:** React Context + hooks locais (`apps/mobile/lib/plant-context.tsx` com polling a cada 30s)
- **Armazenamento seguro:** `expo-secure-store ~58.0.4` (com fallback `localStorage` para Web em `apps/mobile/lib/api.ts`)
- **Notificações push:** `expo-notifications ~58.1.11` + `expo-device` + `expo-constants` (`apps/mobile/hooks/usePushNotifications.ts`)
- **Gráficos atuais:** Nenhum pacote de gráficos instalado — barras feitas manualmente com `View` (`apps/mobile/app/(tabs)/generation.tsx`)
- **Testes:** Vitest **5.1.2** configurado na raiz do monorepo (`npm test`), onde já rodam 44 testes de domínio e adaptadores

### Backend / API consumida pelo app (`src/http-app.ts` → `https://ewmonitor-nu.vercel.app`)
- Node.js + TypeScript + Neon Postgres (schema `monitor` com RLS por cliente em `monitor.plant_customers`) + Neon Auth (JWT 15 min com refresh via `x-neon-session`).
- Fabricantes já integrados no coletor: **Fronius Solar.web**, **Huawei FusionSolar**, **Fox ESS (FoxCloud)** e **Intelbras Solar Plus** (Hoymiles previsto para Fase 2).

---

## 2. Telas atuais e origem dos dados

| Tela atual | Arquivo | Endpoints consumidos | Dados recebidos |
|---|---|---|---|
| Layout raiz / Auth gate | `apps/mobile/app/_layout.tsx` | `POST /api/push-tokens` | Verifica token salvo no `SecureStore` e registra Expo Push Token (fora do Expo Go) |
| Login | `apps/mobile/app/login.tsx` | `POST /auth/sign-in` | `token` (JWT) + `sessionToken` (`x-neon-session`) |
| Início (2D) | `apps/mobile/app/(tabs)/index.tsx` + `components/EnergyFlow2D.tsx` | `GET /api/plants` (via `PlantProvider`, 30s) | `id, name, kwp, city, has_battery, pv_w, load_w, grid_w, battery_w, battery_soc, grid_status, work_mode, today_kwh, month_kwh, last_ts, open_alert_count` |
| Geração | `apps/mobile/app/(tabs)/generation.tsx` | `GET /api/plants/:id?range=day` | `readings[]` (`ts, pv_w, load_w, battery_soc, grid_voltage_v, grid_status, work_mode`), `dailyEnergy[]` (`day, generated_kwh, consumed_kwh, exported_kwh, imported_kwh`) |
| Alertas | `apps/mobile/app/(tabs)/alerts.tsx` | `GET /api/alerts` | `id, type, severity, status, opened_at, resolved_at, plant_name, data` |
| Ajustes | `apps/mobile/app/(tabs)/settings.tsx` | `GET /api/alert-settings`, `PUT /api/alert-settings` | `type, enabled, quiet_start, quiet_end` por usuário |

---

## 3. Onde cada peça nova vai morar

Tudo novo fica isolado e controlado pela feature flag **`visualClareza3D`** (`__DEV__` ligado por padrão em desenvolvimento, desligado em produção até aprovação — também alternável em Perfil no build DEV). As telas 2D atuais continuam intactas quando a flag estiver desligada.

```text
apps/mobile/
  lib/
    feature-flags.ts              # Flag visualClareza3D (DEV=true, PROD=false) + override local
    clareza3d/
      domain/                     # FASE 1 — TypeScript puro (sem React Native), testado no Vitest
        types.ts                  # PlantSnapshot, Capabilities, WeatherKind, TimeOfDay, Scenario, SceneProps
        adapters.ts               # Adaptadores de MobilePlant/PlantDetail (por fabricante) -> PlantSnapshot
        scenario.ts               # deriveScenario(snapshot, now) + autonomia + coluna rede
        sun-time.ts               # Cálculo nascer/pôr do sol (SunCalc) -> dia | amanhecer | por | noite
        weather.ts                # Mapeamento WMO -> WeatherKind + cliente opcional com cache 15 min
        texts.ts                  # Textos exatos da seção 8.4 + formatadores PT-BR (vírgula/milhar)
        __tests__/                # Testes Vitest cobrindo os 13 cenários, fronteiras ±0,05, sem medidor/bateria, offline
      theme/                      # FASE 2 — Tokens exatos de referencia/tokens.json + Plus Jakarta Sans
        tokens.ts                 # Paletas claro/escuro, fluxos, status, tipografia, raios, espaços
        ThemeContext.tsx          # Claro / Escuro / Automático + Modo econômico
      scene/                      # FASES 3 e 4 — Maquete isométrica 390:360
        scene-logic.ts            # Port fiel de referencia/cena/cena-logica.js (paletas, visibilidade, selos)
        static-svg-template.ts    # Conteúdo de referencia/cena/cena-estatica.svg.txt
        animated-paths.ts         # Dados de referencia/cena/cena-camada-animada.json
        IsometricScene.tsx        # SvgXml (camada parada memorizada) + Reanimated (fluxos/clima) + regras 7.9
        EconomicDiagram.tsx       # Direção 3 (modo econômico / fallback < 24 fps / reduzir movimento)
      components/                 # FASE 2 — Componentes base da seção 6 (sem sombras, sem emojis, Lucide)
        Card.tsx, TopBar.tsx, StatusBanner.tsx, NowCard.tsx, KpiGrid.tsx,
        DayChartCard.tsx, MonthCard.tsx, SegmentedControl.tsx, ToggleSwitch.tsx, ListRow.tsx
      screens/                    # FASES 5, 6 e 7 — Telas Clareza 3D
        Home3DScreen.tsx          # Início + Modo Ilha (queda de energia) + Sem medidor
        StatsScreen.tsx           # Estatísticas (Dia/Mês/Ano/Tudo)
        EconomyScreen.tsx         # Economia
        EquipmentScreen.tsx       # Equipamentos + Bateria + Módulos
        NotificationsScreen.tsx   # Notificações (aberta pelo sino do topo)
        SupportScreen.tsx         # Suporte (aberta pelo balão do topo)
        ProfileScreen.tsx         # Perfil (Aparência, Modo econômico, Avisos, Tarifa, Sair, ApexCode/LGPD)
        DevSceneGalleryScreen.tsx # Galeria de testes (seção 11, acessível só em __DEV__)
```

### Integração com Expo Router sem quebrar o 2D
- `apps/mobile/app/(tabs)/_layout.tsx` verifica `visualClareza3D`:
  - **Desligada:** mantém exatamente as 4 abas 2D atuais (`Início`, `Geração`, `Alertas`, `Ajustes`).
  - **Ligada:** exibe as 5 abas Clareza 3D (`Início`, `Estatísticas`, `Economia`, `Equipamentos`, `Perfil`) com pílula 52×30 e ícones Lucide, e rotas de stack `/notifications`, `/support`, `/battery`, `/modules` e `/dev-gallery` (só `__DEV__`).

---

## 4. Bibliotecas a adicionar em `apps/mobile` (Seção 7.8)

| Biblioteca | Finalidade |
|---|---|
| `react-native-svg` | Renderização da camada parada (`SvgXml` a partir de `cena-estatica.svg.txt`), caminhos de fluxo, gráfico "Seu dia", anel da bateria |
| `react-native-reanimated` | Animação dos fluxos (`strokeDashoffset` em loop linear), nuvens, chuva, pulso de falha, respeitando pausa e 30 fps |
| `expo-linear-gradient` | Degradê vertical do céu conforme clima e hora real |
| `expo-font` + `@expo-google-fonts/plus-jakarta-sans` | Fonte oficial **Plus Jakarta Sans** (400, 500, 600, 700, 800) embutida no app |
| `lucide-react-native` | Ícones de traço 1,8 / 2,0 na grade 24 (zero emojis em toda a interface) |
| `suncalc` (+ `@types/suncalc`) | Cálculo local de nascer e pôr do sol por `lat/lon` |

*(Obs.: nenhuma alteração de dependências no backend nem no banco de dados.)*

---

## 5. Mapeamento: Dados existentes → `PlantSnapshot` (Seção 8.1)

| Campo de `PlantSnapshot` | Origem atual na API (`GET /api/plants` e `/api/plants/:id`) | Observações / Normalização |
|---|---|---|
| `plantId`, `name`, `city`, `kwp` | `p.id`, `p.name`, `p.city`, `Number(p.kwp)` | Já existe para todas as marcas (Fronius já convertido de Wp → kWp) |
| `property` | **Não existe no banco** | Padrão `'casa'` (com opção de escolha local por usina no Perfil/Galeria ou inferência futura) |
| `capabilities.hasMeter` | `p.load_w !== null \|\| p.grid_w !== null` (ou presença de device `kind === 'meter'`) | Se `false`, `loadKw` e `gridKw` viram `null` e o app exibe o layout `05-ongrid-sem-medidor` |
| `capabilities.hasBattery` | `Boolean(p.has_battery)` ou `p.kind === 'hybrid'` | Já existe no banco |
| `capabilities.perModule` / `microinverter` | **Não existe ainda** (Hoymiles é Fase 2) | `false` por padrão até entrada de microinversores |
| `capabilities.exportLimit` | **Não existe normalizado** | `false` por padrão |
| `pvKw` | `Number(p.pv_w ?? 0) / 1000` | Sempre `>= 0` |
| `loadKw` | `p.load_w !== null ? Number(p.load_w) / 1000 : null` | `null` quando sem medidor (nunca exibir `0,0 kW` falso) |
| `gridKw` | `p.grid_w !== null ? normalizeGridSign(provider, Number(p.grid_w)) / 1000 : null` | **Convenção Clareza 3D:** `+` vai para a rede, `-` vem da rede. Adaptador por marca normaliza o sinal (ex.: Fronius `PowerGrid` negativo = exportando → inverte sinal; Huawei/Fox ESS verificados no adaptador) |
| `batteryKw` | `p.battery_w !== null ? normalizeBatterySign(provider, Number(p.battery_w)) / 1000 : null` | **Convenção Clareza 3D:** `+` carregando, `-` descarregando |
| `soc` | `p.battery_soc !== null ? Number(p.battery_soc) : null` | `0–100`, já existe |
| `gridAvailable` | `p.grid_status === 'off' \|\| p.work_mode === 'backup' ? false : p.grid_status === 'on' ? true : null` | Já existe |
| `inverterFault` | `p.work_mode === 'fault'` ou alerta aberto `inverter_fault` → `{ code, text }` | `null` quando normal |
| `exportLimited` | `false` (até existir sinalização de grid zero no coletor) | — |
| `lastUpdate` | `new Date(p.last_ts)` | Se `null`, tratado como `offline` |
| `lat`, `lon` | **Existem em `monitor.plants` (`lat, lng`), mas `GET /api/plants` ainda não projeta esses 2 campos** | Usamos `lat/lng` quando disponíveis (podemos expor de forma aditiva não-destrutiva ou fallback Videira/SC `-27.008, -51.152`) |
| `modules` | **Não existe hoje** | `undefined` (tela Módulos oculta grade por módulo até existir dado real) |

---

## 6. O que NÃO existe hoje (Regra 4: nada inventado)

Para cumprir rigorosamente a regra *"O que o app ainda não calcula fica fora até existir. Não invente"*:

1. **Tipo do imóvel (`casa | solo | galpao`):** não existe coluna no banco hoje. Usaremos `'casa'` como padrão (com seletor local opcional por usina no Perfil/Galeria de testes).
2. **Clima / temperatura real (código WMO):** ainda não há integração meteorológica no backend. Na Fase 1 implementamos o mapeador WMO completo e o fallback oficial da seção 8.2 (`parcial` de dia, `sol` à noite, **sem temperatura na pílula** quando indisponível). Se você aprovar futuramente uma API meteorológica comercial (ex.: Open-Meteo plano comercial ou WeatherAPI), plugamos no adaptador de clima sem mexer na UI.
3. **Curva prevista do dia / previsão de amanhã / meta mensal (`% do previsto`):** não há modelo de irradiância prevista hoje. Os elementos de "Previsto" e indicador "Amanhã" só aparecem quando houver dado real; sem bateria e sem previsão, mostramos apenas os indicadores com dado real.
4. **Dados por módulo (microinversor / módulo fraco):** Hoymiles fica para Fase 2; `perModule = false`.
5. **Métricas derivadas ainda não cadastradas no banco:** tarifa personalizada por usina (salvaremos localmente no Perfil para cálculo opcional de Economia, deixando claro quando não configurada), ciclos da bateria, créditos acumulados com validade de 60 meses, árvores equivalentes, lista de cargas essenciais de backup, documentos da usina e sistema de chamados de suporte (mantemos o atalho direto de WhatsApp oficial).
6. **Coordenadas `lat`/`lng` na resposta de `GET /api/plants`:** já existem na tabela `monitor.plants`, basta incluí-las de forma puramente aditiva no `SELECT` quando necessário (sem alterar nada existente).

---

## 7. Cronograma de execução (1 fase por aprovação)

- **Fase 0 (esta):** Reconhecimento + `PLANO.md` na branch `design/clareza-3d` → **aguardando sua aprovação**.
- **Fase 1:** Domínio puro (`PlantSnapshot`, adaptadores por fabricante, `deriveScenario`, `SunCalc`, WMO, textos PT-BR) + testes Vitest cobrindo todos os 13 cenários e fronteiras.
- **Fase 2:** Tokens, Plus Jakarta Sans, ícones Lucide, componentes base (Seção 6) e barra de 5 abas atrás da flag `visualClareza3D`.
- **Fase 3:** Cena parada (3 imóveis × 3 sistemas × 9 climas) + Galeria DEV conferida contra `20-cena-13-cenarios.png` e `21-cena-9-climas.png`.
- **Fase 4:** Animações (fluxos com velocidade proporcional à potência, chuva, nuvens, estrelas, relâmpago, neblina, pulso) + regras de bateria (pausa fora de foco, congelamento 60s, 30 fps, reduzir movimento).
- **Fase 5:** Tela Início completa ligada ao dado real (incluindo sem medidor, offline, falha e Modo Ilha).
- **Fase 6:** Demais telas (Estatísticas, Economia, Equipamentos, Bateria, Módulos, Notificações, Suporte, Perfil).
- **Fase 7:** Tema escuro, Modo econômico (Direção 3), leitor de tela (`accessibilityLabel`) e revisão final contra o checklist da Seção 13.
