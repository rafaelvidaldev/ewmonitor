# App EnergieWende · Visual "Clareza 3D"
## Instruções para a IA implementar o novo visual no app existente

> **Como usar (para o Rafael):** coloque a pasta inteira (este arquivo + `referencia/`) na raiz do repositório do app, numa pasta `docs/visual-clareza-3d/`, e mande para a IA (Antigravity, Claude Code etc.): *"Leia docs/visual-clareza-3d/INSTRUCOES.md e execute a Fase 0."* Depois peça uma fase por vez.

---

## 1. Missão

Você vai trocar o visual do app de monitoramento da EnergieWende, que hoje funciona em 2D, pelo visual **Clareza 3D**: uma maquete isométrica da usina do cliente no topo da tela Início, com fluxos de energia animados e céu que segue o clima e a hora reais do local, e, abaixo, blocos de informação no padrão da identidade Clareza.

O resultado precisa ficar **igual às imagens de `referencia/telas/`**, com as mesmas medidas, cores, fontes e textos. Quando a imagem e este texto divergirem, vale o código em `referencia/codigo-telas/` (é o fonte exato das imagens).

## 2. Regras que não podem ser quebradas

1. **Não quebre o que funciona.** Trabalhe numa branch nova `design/clareza-3d`. Não altere integrações com fabricantes, autenticação, banco de dados nem regras de negócio. Se precisar de dado novo, crie um adaptador; não mexa na fonte.
2. **Feature flag.** O visual novo fica atrás de uma flag `visualClareza3D` (padrão: ligada em desenvolvimento, desligada em produção até aprovação). As telas 2D atuais continuam acessíveis com a flag desligada.
3. **Domínio antes da interface.** A lógica que transforma dados em cena (seção 8) é escrita e testada primeiro, com testes passando, antes de qualquer tela.
4. **Nada de dado inventado.** Se um valor não existe (ex.: sistema sem medidor de consumo), o elemento some da cena e do cartão. Nunca mostrar "0,0 kW" no lugar de "não sabemos". Valor desconhecido = `—`.
5. **Textos em português do Brasil, exatamente como estão aqui.** Números com vírgula decimal e ponto de milhar (`6,8 kW`, `4.512 kWh`, `R$ 21.480`).
6. **Sem emoji** em nenhum lugar. Ícones são de traço (seção 6.10).
7. **Acessibilidade:** toque mínimo de 44 × 44; contraste mínimo 4,5:1 para texto; a cena tem uma descrição em texto para leitor de tela.
8. Ao fim de cada fase, rode o app, tire capturas das telas feitas em 390 de largura e compare lado a lado com `referencia/telas/`. Liste as diferenças que encontrou e corrija antes de seguir.

## 3. Fase 0 · Reconhecer o projeto (faça antes de codar)

1. Identifique o stack (React Native/Expo, Flutter, nativo, web/Capacitor) e as bibliotecas de navegação, estado e gráficos já usadas.
2. Liste as telas atuais e como os dados chegam a elas (de qual serviço vêm geração, consumo, rede, bateria, status, histórico).
3. Escreva `docs/visual-clareza-3d/PLANO.md` com: stack encontrado, onde cada peça nova vai morar, quais bibliotecas vai adicionar (seção 7.8), e o mapeamento entre os dados que existem e o `PlantSnapshot` da seção 8.1. Aponte o que **não** existe hoje (ex.: dado por módulo, temperatura do clima).
4. Pare e mostre o plano. Só siga para a Fase 1 depois da aprovação.

## 4. O que tem no pacote

```
referencia/
  telas/                    capturas de cada tela (2x) — o alvo visual
  codigo-telas/             fonte exato de cada tela (HTML com estilos inline; px = dp/pt)
  cena/
    cena-visualizador.html  abra no navegador: a maquete com todos os seletores. É a fonte da verdade da cena.
    cena-completa-template.html  marcação completa da cena com marcadores {{...}}
    cena-logica.js          lógica que preenche os marcadores (paletas, cenários, textos, visibilidade)
    cena-animacoes.css      animações (fluxo, chuva, estrelas, nuvens, relâmpago, neblina, pulso)
    cena-estatica.svg.txt   só a camada parada (terreno, construções, equipamentos), com marcadores
    cena-camada-animada.json  caminhos dos fluxos, posição dos selos, alerta e módulo fraco, por imóvel
  tokens.json               cores (claro/escuro), status, fluxo, tipografia, raios, espaços
```

Mapa das capturas:

| Arquivo | Tela |
|---|---|
| `00-direcao1-clareza3d.png` | Início · referência principal da direção escolhida |
| `00-simulador-galeria-de-cenas.png` | Galeria de testes (seção 11) |
| `01-inicio-casa-ongrid-claro.png` | Início completa (rolagem inteira), residencial on-grid, tema claro |
| `02-inicio-casa-hibrido-escuro-noite.png` | Início completa, híbrido, tema escuro, noite |
| `03-inicio-usina-solo.png` / `04-inicio-comercial-escuro-chuva.png` | Início para solo e comercial |
| `05-ongrid-sem-medidor.png` | Adaptação: sistema sem medidor de consumo |
| `06-microinversores-mapa-modulos.png` | Equipamentos › Módulos (microinversor) |
| `07-bateria.png` | Equipamentos › Bateria |
| `08-queda-de-energia.png` | Início em modo ilha (falta de energia) |
| `09` a `14` | Estatísticas, Economia, Equipamentos, Notificações, Suporte, Perfil (escuro) |
| `20-cena-13-cenarios.png` / `21-cena-9-climas.png` | Todos os estados da maquete |
| `22-sistema-visual.png` | Paleta, tipografia e componentes |
| `00-direcao2-...` / `00-direcao3-...` | Alternativas. **Não implementar a Direção 2.** A Direção 3 vira o "modo econômico" (seção 10) |

## 5. Tokens

Tudo está em `referencia/tokens.json`. Resumo:

**Fonte:** Plus Jakarta Sans (400, 500, 600, 700, 800), embutida no app. Nenhuma outra fonte.

| Token | Claro | Escuro |
|---|---|---|
| fundo da tela | `#F1F4FA` | `#060B22` |
| cartão | `#FFFFFF` | `#0D1638` |
| borda do cartão | `#DCE2EC` | `#1E2A58` |
| texto | `#15171C` | `#F1F4FA` |
| texto de apoio | `#535A6B` | `#A7B0CB` |
| números | `#0B1E6D` | `#FFFFFF` |
| fundo suave (blocos internos) | `#F1F4FA` | `#131E4A` |
| aba ativa | `#0B1E6D` | `#FFC400` |
| aba inativa | `#6B7387` | `#8C96B5` |
| selo/destaque (fundo) | `#FFF3C4` | `rgba(255,196,0,0.16)` |
| texto do selo | `#15171C` | `#FFD54D` |
| barra (trilho) / barra cheia | `#DCE3F2` / `#0B1E6D` | `#1F2B5E` / `#FFC400` |
| link | `#0B1E6D` | `#FFD54D` |

**Cores de fluxo (iguais nos dois temas):** geração `#FFC400` · consumo `#4D8DFF` · vai para a rede `#19B37A` · vem da rede `#FF7A1A` · bateria `#9B6BFF` · sem rede/falha `#E5484D` · parado `#9AA3B8`.

**Status** (fundo / texto / círculo do ícone):

| Tom | Claro | Escuro |
|---|---|---|
| ok | `#E3F6EE` / `#0B6B47` / `#19B37A` | `rgba(25,179,122,0.16)` / `#5FDDAE` / `#19B37A` |
| info | `#EAF0FF` / `#0B1E6D` / `#2F6BEA` | `rgba(77,141,255,0.16)` / `#A9C4FF` / `#4D8DFF` |
| atenção | `#FFF0E2` / `#8A3A00` / `#FF7A1A` | `rgba(255,122,26,0.16)` / `#FFB27A` / `#FF7A1A` |
| alerta | `#FDECEC` / `#A3161B` / `#E5484D` | `rgba(229,72,77,0.18)` / `#FF9A9D` / `#E5484D` |

**Sem sombras** nos cartões (só borda de 1). **Sem degradê** em nada da interface; degradê só no céu da cena.

## 6. Componentes base

Medidas para um layout de 390 de largura (px = dp/pt). Em telas maiores, os cartões continuam com 12 de margem lateral e a cena acompanha a largura mantendo a proporção 390:360.

**6.1 Cartão.** Fundo `cartão`, borda 1 `borda`, raio 20, padding 16, espaço interno entre itens 8, margem `0 12`, distância de 12 entre blocos.

**6.2 Barra do topo (Início).** Padding `14 16 12 20`. À esquerda, um botão (seletor de usina): linha 1 com cidade · potência (12/600, apoio), linha 2 com o nome da usina (19/800, −0,01em) + chevron para baixo 18. À direita, dois botões circulares de 44 (fundo cartão, borda 1): Suporte (ícone balão) e Notificações (sino). Com notificação nova, ponto vermelho `#E5484D` de 9, com borda 2 da cor do cartão, no canto superior direito do sino (top 9, right 10).

**6.3 Cartão da cena.** Margem `0 12`, raio 28, borda 1, conteúdo cortado no raio. Dentro, a cena (seção 7) ocupando a largura toda. Duas pílulas sobre a cena, a 12 do topo:
- esquerda: ícone do clima 16 + `27° · Ensolarado` (12,5/700, `#15171C`, fundo `rgba(255,255,255,0.92)`, padding `6 11 6 8`, raio 999);
- direita: ponto verde 7 + `Atualizado 10:42` (12/600). Sem dado recente: `Último dado 08:40`.

**6.4 Faixa de status.** Margem `12 12 0`, padding `14 16`, raio 20, fundo do tom. Círculo 34 na cor do ícone com ícone branco 18 (check para ok; triângulo para os demais). Título 15/800 e frase 13 (altura de linha 1,4), ambos na cor de texto do tom.

**6.5 Cartão "AGORA".** Rótulo `AGORA` (13/700, apoio). Três colunas iguais: ponto 8 colorido + rótulo (12/600) e valor (20/800, números). Colunas: `Gerando` (amarelo) · `Casa usa`/`Sítio usa`/`Empresa usa` (azul) · rede (rótulo e cor conforme 8.5). Abaixo, linha 1 de borda e a frase do momento (14, altura 1,45).

**6.6 Grade de indicadores.** 2 colunas, espaço 10. Cada um: raio 20, padding 14, espaço 4; rótulo 12,5/600 apoio; valor 26/800 (altura 1,1) com unidade 13/700 colada; frase de significado 12 (altura 1,4) apoio. Os quatro da Início: `Gerado hoje` (kWh), `Economia hoje` (R$), `Autoconsumo` (%), e o quarto é `Bateria` (%) se houver bateria ou `Amanhã` (kWh previstos) se não houver. **Todo número vem com uma frase dizendo o que ele significa.**

**6.7 Cartão "Seu dia".** Título 16/800 + link `Ver estatísticas` (12,5/700). Legenda: Geração (linha cheia amarela), Consumo (linha azul `#2F6BEA` claro / `#6FA0FF` escuro), Previsto (tracejado cinza). Gráfico de 120 de altura: área amarela 22% de opacidade + linha 2,4 até a hora atual; consumo linha 2; previsto tracejado `3 4` o dia todo; linha vertical pontilhada na hora atual com bolinha 4 na ponta. Eixo com 6h, 12h, 18h (10, apoio). Abaixo, frase comparando com o previsto.

**6.8 Cartão do mês.** `Dezembro` (16/800) + `até hoje, dia 14` (12,5). Valor 30/800 + `kWh` 14/700; à direita selo `97% do previsto`. Barra de progresso de 10 de altura, raio 999. Frase de significado. Rodapé com `Desde a instalação` e `Árvores equivalentes` (17/800).

**6.9 Barra de abas.** 5 abas: Início, Estatísticas, Economia, Equipamentos, Perfil. Fundo `cartão`, borda superior 1, padding `0 6 20` (área do gesto). Cada aba: ícone 22 dentro de uma pílula 52 × 30 (raio 999; ativa com fundo `selo`), rótulo 11 (800 ativa, 600 inativa). Notificações e Suporte **não** são abas: abrem pelos botões do topo.

**6.10 Ícones.** Traço 1,8 (2 quando ativo), pontas arredondadas, grade 24. Pode usar Lucide: `house`, `chart-column`, `wallet`, `smartphone`, `user`, `bell`, `message-square`, `sun`, `cloud`, `cloud-rain`, `cloud-lightning`, `cloud-fog`, `moon`, `sunrise`, `battery`, `utility-pole`, `zap`, `check`, `triangle-alert`, `chevron-right`, `chevron-down`, `wifi-off`, `settings`, `file-text`, `shield-check`, `plus`, `wrench`, `info`. O desenho exato de cada um também está nos `.dc.html`.

**6.11 Outros.** Controle segmentado (fundo suave, raio 999, padding 4, item 38 de altura, ativo com fundo cartão e texto 700 na cor de números); chave liga/desliga 50 × 30 (ligada `#FFC400` no escuro / `#0B1E6D` no claro); linha de lista (padding 11 vertical, borda superior 1, valor 15/800 à direita). Medidas exatas de cada um estão nos `.dc.html` correspondentes.

## 7. A cena (maquete isométrica)

É a peça principal. Abra `referencia/cena/cena-visualizador.html` no navegador e teste as combinações: o app tem que ficar idêntico.

### 7.1 Geometria

- Área de desenho fixa **390 × 360**, escalada para a largura disponível (proporção mantida).
- Projeção isométrica: `x = 195 + (X − Y) × 0,866` e `y = 208 + (X + Y) × 0,5 − Z`. Todas as coordenadas já estão calculadas nos arquivos; **não redesenhe nada à mão**, porte os polígonos como estão.
- Três imóveis, sobre o mesmo terreno (laje de 210 × 210 com 12 de espessura):
  - **casa:** casa com telhado de duas águas, 12 módulos (2 × 6) na face da frente, inversor e medidor na parede lateral, bateria (só híbrido) na parte de trás da parede, poste da rede à direita, árvores, poste de luz, caminho e sebe;
  - **solo:** 3 mesas de módulos (2 × 8 cada) sobre pilares, casa de inversores à frente à direita, gabinete de bateria (só híbrido), galpão rural à esquerda, poste da rede;
  - **galpao:** galpão com 3 portas de doca, faixa de janelas, cobertura plana com 4 fileiras de 9 módulos, cabine de energia, contêiner de bateria (só híbrido), estacionamento, poste.

### 7.2 Camadas, de trás para frente

1. **Céu:** degradê vertical que depende do clima e da hora (tabela 7.4).
2. **Sol** (disco com halo radial) ou **lua** (disco `#F5F1E3` com brilho) e **estrelas** (34 pontos que piscam).
3. **Nuvens:** até 5, cada uma feita de 3 manchas radiais sobrepostas; derivam 9% para o lado e voltam (34 s).
4. **Maquete parada** (`cena-estatica.svg.txt`): terreno, sombras, construções, módulos, equipamentos, poste, fios, árvores, poças (chuva).
5. **Fluxos animados** e **selos de valor** (`cena-camada-animada.json`), alerta de falha e módulo fraco.
6. **Clima na frente:** chuva (46 gotas), relâmpago (flash branco + raio), neblina (véu + 2 faixas que derivam).
7. **Sem comunicação:** véu cinza com a cena em tons de cinza e a pílula `Sem comunicação há 2 h`.
8. **Degradê de saída** na base (24% da altura) até a cor do fundo da tela, quando a cena encosta no conteúdo (opcional; no cartão da Início não é usado).

### 7.3 Entradas da cena

```ts
type SceneProps = {
  property: 'casa' | 'solo' | 'galpao';
  system: 'ongrid' | 'micro' | 'hibrido';
  weather: 'sol' | 'parcial' | 'nublado' | 'chuva' | 'tempestade' | 'neblina';
  time: 'dia' | 'amanhecer' | 'por' | 'noite';
  // valores reais (ver seção 8). null = não medido → elemento some
  pvKw: number; loadKw: number | null; gridKw: number | null; batteryKw: number | null; soc: number | null;
  flags: { gridOff: boolean; fault: boolean; offline: boolean; limited: boolean; weakModuleIndex: number | null };
  plantKwp: number;            // para normalizar a velocidade dos fluxos
  showChips?: boolean;         // padrão true
};
```

No protótipo, a cena recebe um `scenario` e usa valores de exemplo (tabela `S` em `cena-logica.js`). **No app, os valores vêm do dado real**; o cenário só serve para escolher textos e estados (seção 8.3).

### 7.4 Luz por clima e hora

A paleta completa (céu, laje, paredes, telhado, módulos, janelas, árvores, equipamentos, opacidade da sombra, brilho nos módulos) está em `cena-logica.js`, objetos `DAY`, `NIGHT` e os ajustes por clima. Ordem de prioridade: **noite** (e noite chuvosa) › tempestade › chuva › neblina › nublado › amanhecer › pôr do sol › sol entre nuvens › sol. Pontos que não podem faltar:

- **Dia de sol:** sombra da casa a 16% de opacidade, reflexo nos módulos a 20%.
- **Noite:** janelas `#FFC94D` acesas, poste de luz com halo, selos escuros (`rgba(9,20,70,0.9)`, texto branco), sem sombra.
- **Chuva:** laje mais escura e poças brancas a 18%; **tempestade:** idem + janelas acesas + relâmpago.
- **Amanhecer:** sol à esquerda e baixo, céu do azul ao pêssego. **Pôr do sol:** sol à direita, fachada alaranjada.
- O céu **segue o clima real**; o tema claro/escuro do app **não** muda a cena.

### 7.5 Fluxos de energia

Cada fluxo é um caminho (em `cena-camada-animada.json`) desenhado duas vezes:
1. "trilho": traço 7, opacidade 0,22, na cor do fluxo;
2. "partículas": traço 4,5, ponta redonda, tracejado `0 11` (vira uma fila de bolinhas), com o deslocamento do tracejado indo de 0 a −22 em loop linear.

| Fluxo | Cor | Aparece quando |
|---|---|---|
| `pv` solar → inversor | `#FFC400` | `pvKw > 0,05` |
| `load` inversor → imóvel | `#4D8DFF` | `loadKw` medido e `> 0,05` |
| `exp` inversor → rede | `#19B37A` | `gridKw > 0,05` (e existe medidor) |
| `imp` rede → inversor | `#FF7A1A` | `gridKw < −0,05` (e existe medidor) |
| `batC` inversor → bateria | `#9B6BFF` | `batteryKw > 0,05` |
| `batD` bateria → inversor | `#9B6BFF` | `batteryKw < −0,05` |

Nada aparece com o sistema offline. **Velocidade** (duração de uma volta): `normalizado = |kW| ÷ plantKwp × 7,2` e `duração = limitar(2,3 − normalizado × 0,24, 0,45 s, 2,3 s)`. Mais potência = mais rápido.

### 7.6 Selos de valor na cena

Caixa 82 × 36, raio 12, borda 1, ponto 3,4 na cor do fluxo, rótulo 9,6/600 e valor 13,6/800. Posições por imóvel em `cena-camada-animada.json` (`selos`). Conteúdo:
- **Solar:** `Solar` / `6,8 kW`; com limitação de injeção `Solar · limitado`; à noite com zero `Solar · noite`.
- **Imóvel:** `Casa` / `Sítio` / `Empresa` + consumo. Some sem medidor.
- **Rede:** `Vai p/ rede` (verde) / `Vem da rede` (laranja) / `Rede` (cinza, parada) / `Rede caiu` + `sem energia` (vermelho). Some sem medidor.
- **Bateria:** `Bateria 62%` / `+4,4 kW` carregando, `−2,3 kW` descarregando. Só no híbrido.

### 7.7 Estados especiais

- **Rede caiu:** círculo vermelho 9 com X branco sobre o poste.
- **Falha no equipamento:** anel vermelho pulsando (escala 0,6 → 1,7, some, 1,4 s) sobre o inversor + bolinha 7,5 com `!`; LED do inversor vermelho.
- **Sem comunicação:** véu cinza + pílula escura com ícone wifi cortado.
- **Módulo fraco (microinversor):** o módulo fica laranja `#FF7A1A` 35% com borda 2 e pisca (1,6 s). Só quando houver dado por módulo e um módulo abaixo do esperado.
- **Sem bateria:** gabinete/bateria somem. **Microinversor:** inversor de parede vira um gateway pequeno.

### 7.8 Como implementar conforme o stack

- **React Native / Expo:** `react-native-svg`. Camada parada: monte a string de `cena-estatica.svg.txt` trocando os marcadores `{{...}}` pelos valores de `cena-logica.js` e renderize com `SvgXml` (memorize por combinação de imóvel/sistema/clima/hora). Camada animada: componentes `Path` animados com `react-native-reanimated` (`useAnimatedProps` no `strokeDashoffset`). Céu com `expo-linear-gradient`; sol, lua e nuvens com `RadialGradient` do svg; chuva com 46 `Animated.View` (ou `@shopify/react-native-skia`, se já estiver no projeto).
- **Flutter:** camada parada com `flutter_svg` (`SvgPicture.string`); fluxos em `CustomPainter`, desenhando as bolinhas ao longo do `Path` com `PathMetrics` e um `AnimationController` em loop; clima com `Stack` + widgets animados; pausa com `TickerMode`.
- **Web / PWA / Capacitor:** use `cena-completa-template.html` e `cena-animacoes.css` quase como estão.
- Se o renderizador não respeitar `display="none"` dentro do SVG, retire do texto os grupos escondidos antes de renderizar.

### 7.9 Bateria do celular e desempenho

- Animar só com a cena visível e o app em primeiro plano; pausar ao trocar de aba, bloquear a tela ou ir para segundo plano.
- Depois de 60 s sem toque, congelar no quadro atual; voltar ao rolar ou tocar.
- Limitar a 30 quadros por segundo.
- "Reduzir movimento" do sistema, modo de economia de bateria ou o **Modo econômico** do Perfil ligados → cena parada (sem fluxo, chuva, nuvens).
- Nada de desfoque (blur) em tempo real. Só opacidade e deslocamento animam.

### 7.10 Leitor de tela

A cena tem `accessibilityLabel` com a frase do momento, por exemplo: `Casa: solar 6,8 kW, consumo 2,1 kW, ensolarado`.

## 8. Do dado real para a cena

Escreva esta camada primeiro, com testes unitários (Vitest/Jest/flutter_test) cobrindo todos os cenários, antes de tocar em telas.

### 8.1 Estado único

```ts
type PlantSnapshot = {
  plantId: string; name: string; city: string; kwp: number;
  property: 'casa' | 'solo' | 'galpao';          // cadastro da usina
  capabilities: { hasMeter: boolean; hasBattery: boolean; perModule: boolean; microinverter: boolean; exportLimit: boolean };
  pvKw: number;
  loadKw: number | null;        // null sem medidor
  gridKw: number | null;        // + vai para a rede, − vem da rede; null sem medidor
  batteryKw: number | null;     // + carregando, − descarregando
  soc: number | null;           // 0–100
  gridAvailable: boolean | null;
  inverterFault: { code: string; text: string } | null;
  exportLimited: boolean;       // grid zero atuando
  lastUpdate: Date;
  lat: number; lon: number;
  modules?: { index: number; watts: number }[];   // micro
};
```

Escreva um adaptador por fabricante que já existe no app (Huawei FusionSolar, Fronius Solar.web, Hoymiles S-Miles, Fox ESS FoxCloud) para este formato, sem alterar o serviço original. `system` = `micro` se `microinverter`, `hibrido` se `hasBattery`, senão `ongrid`.

### 8.2 Hora do dia e clima

- Hora: calcule nascer e pôr do sol para `lat/lon` no próprio celular (ex.: biblioteca SunCalc). `amanhecer` = nascer ± 45 min; `por` = pôr ± 45 min; `noite` fora do período de sol; `dia` no resto.
- Clima: código WMO da previsão para a coordenada (se usar Open-Meteo em produto comercial, é preciso o plano pago e o crédito à fonte na tela). Mapeamento: `0–1` sol · `2` parcial · `3` nublado · `45, 48` neblina · `51–67`, `80–82` chuva · `95–99` tempestade · neve (`71–77`, `85–86`) → nublado. Atualizar a cada 15 min. Sem previsão disponível: `parcial` de dia, `sol` à noite (céu limpo), sem temperatura na pílula.

### 8.3 Cenário (para textos e estados)

```ts
function deriveScenario(s: PlantSnapshot, now: Date): Scenario {
  if (now.getTime() - s.lastUpdate.getTime() > 30 * 60_000) return 'offline';
  if (s.inverterFault) return 'falha';
  if (s.gridAvailable === false) return s.pvKw > 0.05 ? 'queda' : 'backup';
  if (s.exportLimited) return 'gridzero';
  const bat = s.batteryKw ?? 0, grid = s.gridKw;
  if (s.capabilities.hasBattery) {
    if (bat > 0.05) return 'carregando';
    if (bat < -0.05) return grid !== null && grid < -0.05 ? 'elevado' : 'descarga';
    if ((s.soc ?? 0) >= 99 && grid !== null && grid > 0.05) return 'cheia';
  }
  if (s.pvKw <= 0.05) return 'noite';
  if (grid === null) return 'excedente';        // sem medidor: só sabemos que está gerando
  if (grid > 0.05) return 'excedente';
  if (grid < -0.05) return 'insuficiente';
  return 'autoconsumo';
}
```

Testes obrigatórios: os 13 cenários, sistema sem medidor, sistema sem bateria, dado atrasado (> 30 min), valores na fronteira (±0,05).

### 8.4 Textos por cenário

`{x}` = valor real formatado (`6,8 kW`), `{imóvel}` = casa / propriedade / empresa, `{soc}` = carga da bateria.

| Cenário | Tom | Título | Subtítulo (faixa de status) | Frase do "AGORA" |
|---|---|---|---|---|
| excedente | ok | Tudo certo | Usina gerando acima do consumo. | Sobrando energia: {rede} estão indo para a rede e viram crédito na sua conta. |
| insuficiente | ok | Tudo certo | Usina funcionando normalmente. | O sol não está dando conta agora. A rede completa {rede}. |
| autoconsumo | ok | Tudo certo | Usina funcionando normalmente. | Tudo o que o telhado gera, a {imóvel} está usando na hora. |
| noite | ok | Tudo certo | Noite: a geração volta amanhã cedo. | A {imóvel} está usando a energia da rede. O solar volta às {hora do nascer}. |
| carregando | ok | Carregando a bateria | A sobra do solar está guardada para a noite. | A sobra do solar está carregando a bateria ({soc}%). À noite ela devolve essa energia. |
| cheia | ok | Bateria cheia | Bateria em 100%. | Bateria cheia. A sobra de {rede} vai para a rede e vira crédito. |
| descarga | ok | Bateria em uso | Usando a energia guardada durante o dia. | A bateria está abastecendo a {imóvel}. Neste ritmo, dura cerca de {autonomia}. |
| elevado | atenção | Consumo alto agora | Solar, bateria e rede trabalhando juntos. | A {imóvel} está pedindo {consumo}. Bateria e rede completam o que o sol não dá. |
| queda | alerta | Falta de energia na rua | Sua {imóvel} segue ligada pelo backup. | A rede caiu às {hora}. Bateria {soc}% e solar mantêm o essencial ligado. |
| backup | alerta | Backup ligado | Sem rede: a bateria segura o essencial. | Sem rede e sem sol, a bateria ({soc}%) mantém o essencial por cerca de {autonomia}. |
| gridzero | info | Geração limitada | Grid zero ativo: sem envio para a rede. | O inversor está segurando a geração para não mandar energia para a rede. |
| offline | atenção | Sem comunicação | Último dado recebido às {hora}. | Não recebemos dados há {tempo}. Quase sempre é o Wi-Fi do inversor. Toque para ver como resolver. |
| falha | alerta | Inversor parado | {texto do erro}. Já avisamos a equipe. | O inversor parou por segurança. A EnergieWende já recebeu o alerta e vai entrar em contato. |

Autonomia = energia útil da bateria ÷ consumo atual, arredondada para horas inteiras ("cerca de 6 horas"). Sem dado para calcular, omitir a frase da autonomia.

### 8.5 Coluna "rede" do cartão AGORA

`Vai p/ rede` (ponto verde) · `Vem da rede` (laranja) · `Rede` (cinza, parada) · `Sem rede` (vermelho, valor `—`). Sem medidor, o cartão AGORA vira o da tela `05-ongrid-sem-medidor.png`: só a geração (30/800) + `94% da potência do sistema` + o bloco de convite ao medidor inteligente.

## 9. Telas

Monte cada tela igual à captura e ao `.dc.html` de mesmo nome. Ordem e conteúdo:

1. **Início** (`Dir1-Clareza3D`, `Inicio-*`): barra do topo › cartão da cena › faixa de status › AGORA › 4 indicadores › Seu dia › mês › barra de abas. Toque no nome da usina abre a troca de usina (cliente com mais de uma).
2. **Início em queda de energia** (`Sist-Queda`): depois da faixa de status entra o cartão **MODO ILHA** (sem rede desde, bateria e autonomia, o que está ligado no backup, o que desliga) com os botões `Avisar a Celesc` e `Dicas para durar mais`.
3. **Estatísticas:** segmentado Dia/Mês/Ano/Tudo; navegação de mês; total + selo do previsto; barras diárias (hoje em azul cheio) com tracinho laranja do previsto; "Para onde foi a energia" (barra dividida + 4 linhas); comparação com o mesmo mês do ano anterior.
4. **Economia:** bloco azul `#0B1E6D` com a economia desde a instalação (40/800) e "Em quanto tempo se paga" (barra amarela); 2 indicadores (mês atual, créditos guardados com validade de 60 meses); conta do mês anterior (sem solar × pagou × economia) + `Como calculamos`; barras de economia por mês.
5. **Equipamentos:** linha "Tudo comunicando · última leitura"; um cartão por equipamento (inversor, bateria, módulos, medidor) com selo de estado e 1–3 linhas de dados; `Ver detalhes` leva à Bateria ou aos Módulos; Documentos da usina (manual, garantia, projeto/homologação).
6. **Bateria** (`Sist-Hibrido-Bateria`): anel de carga 150 (traço 14, roxo sobre `#ECE6FF`); previsão de carga cheia; Autonomia e Ciclos; gráfico da carga no dia com linha de reserva; modo de uso; "O essencial da casa" (cargas de backup).
7. **Módulos** (`Sist-Micro`): cena sem selos com o módulo fraco piscando; mapa do telhado na mesma grade do projeto (2 × 6 na casa), cada módulo com watts, cor por desempenho, módulo fraco laranja com contorno `#FFD8BD`; cartão de aviso laranja; lista de microinversores.
8. **Notificações:** prévia "Assim chega no celular" (cartão escuro); filtros Tudo/Alertas/Avisos/Resumos; grupos HOJE / ESTA SEMANA; cada item com ícone num quadrado 38 (raio 12) no tom, título 14,5/800, hora, ponto vermelho se não lido.
9. **Suporte:** 4 atalhos em grade (WhatsApp (49) 3566-2831 em destaque azul, Abrir chamado, Agendar limpeza, Dúvidas comuns); chamado aberto com barra de 4 etapas; perguntas frequentes; garantia.
10. **Perfil:** cliente, minhas usinas, Aparência (Claro / Escuro / Automático + Modo econômico), Avisar quando (4 chaves), compartilhar com a família, tarifa usada nos cálculos, sair.

Os números das capturas são exemplos; ligue cada um ao dado real equivalente. O que o app ainda não calcula (ex.: árvores equivalentes, ciclos da bateria) fica fora até existir. Não invente.

## 10. Tema escuro e modo econômico

- **Tema:** Claro, Escuro ou Automático (segue o sistema). Só muda a interface (tabela da seção 5). A cena continua seguindo o céu real.
- **Modo econômico** (chave no Perfil): troca a cena pelo **diagrama vivo** (`00-direcao3-diagrama-modo-economico.png`): nós circulares (sol, casa, bateria, rede) ligados por linhas com espessura proporcional à potência e as mesmas partículas. Também é o fallback automático para celulares fracos (ex.: se a cena cair abaixo de 24 quadros por segundo de forma sustentada).

## 11. Galeria de testes (só em desenvolvimento)

Crie uma tela escondida, acessível só em build de desenvolvimento, igual a `00-simulador-galeria-de-cenas.png`: o celular à esquerda e botões para trocar imóvel, sistema, cenário (os de bateria só no híbrido), clima, horário e tema, alimentando a cena e os textos com os valores de exemplo de `cena-logica.js`. É com ela que a fidelidade será conferida.

## 12. Fases e critérios de aceite

| Fase | Entrega | Pronto quando |
|---|---|---|
| 0 | Reconhecimento + `PLANO.md` | Plano aprovado |
| 1 | Domínio: `PlantSnapshot`, adaptadores, `deriveScenario`, hora do dia, clima, textos | Todos os testes da seção 8.3 passando; nenhuma tela alterada |
| 2 | Tokens, fonte, componentes base (seção 6) e barra de abas, atrás da flag | Componentes iguais a `22-sistema-visual.png` |
| 3 | Cena parada: 3 imóveis × 3 sistemas × 9 climas | Galeria igual a `20-...` e `21-...` (posições ±2, cores exatas) |
| 4 | Animações: fluxos, chuva, nuvens, estrelas, relâmpago, neblina, pulso; regras de bateria da 7.9 | 60 s de cena animada sem queda perceptível; pausa ao sair da tela comprovada |
| 5 | Início ligada ao dado real, incluindo sem medidor, offline, falha e queda | Início igual a `01` a `05` e `08` com dados de exemplo |
| 6 | Estatísticas, Economia, Equipamentos, Bateria, Módulos, Notificações, Suporte, Perfil | Cada tela igual à captura correspondente |
| 7 | Tema escuro, modo econômico, leitor de tela, revisão final | Checklist da seção 13 completo |

Ao fim de cada fase: commit, push da branch e um resumo curto do que mudou e do que falta.

## 13. Checklist final de fidelidade

- [ ] Fonte Plus Jakarta Sans em todos os textos, pesos certos (números 800).
- [ ] Cores exatas dos tokens; nenhum cinza "parecido".
- [ ] Margem lateral 12, raios 20/28, borda 1, sem sombra nos cartões.
- [ ] Cena na proporção 390:360, igual ao visualizador em todas as combinações testadas.
- [ ] Fluxos com bolinhas andando no sentido certo e mais rápidos com mais potência.
- [ ] Céu muda com clima e hora reais; tema escuro não muda o céu.
- [ ] Nada aparece sem dado: sem medidor, sem bateria, offline.
- [ ] Todo número com sua frase de significado.
- [ ] Textos idênticos à seção 8.4 e às capturas; números no formato brasileiro.
- [ ] Animações param fora da tela, com tela bloqueada, em economia de bateria e com "reduzir movimento".
- [ ] Toque mínimo 44; leitor de tela lê a frase da cena.
- [ ] Telas 2D antigas intactas com a flag desligada.
