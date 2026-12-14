class Component extends DCLogic {
renderVals() {
const p = this.props;
const prop = p.property || 'casa';
const sys = p.system || 'ongrid';
const w = p.weather || 'sol';
const tm = p.time || 'dia';
const scKey = p.scenario || 'excedente';
const meter = (p.meter || 'sim') !== 'nao';
const showChips = (p.chips || 'sim') !== 'nao';
const S = {
  excedente: {pv: 6.8, load: 2.1, bat: 0, soc: 88},
  insuficiente: {pv: 2.4, load: 4.6, bat: 0, soc: 64},
  autoconsumo: {pv: 3.1, load: 3.1, bat: 0, soc: 90},
  noite: {pv: 0, load: 1.2, bat: 0, soc: 40},
  carregando: {pv: 6.2, load: 1.8, bat: 4.4, soc: 62},
  cheia: {pv: 6.5, load: 1.9, bat: 0, soc: 100},
  descarga: {pv: 0, load: 2.3, bat: -2.3, soc: 71},
  elevado: {pv: 4.0, load: 9.5, bat: -3.0, soc: 48},
  queda: {pv: 3.2, load: 4.0, bat: -0.8, soc: 83, gridOff: 1},
  backup: {pv: 0, load: 1.1, bat: -1.1, soc: 57, gridOff: 1},
  gridzero: {pv: 3.0, load: 3.0, bat: 0, soc: 90, limited: 1},
  offline: {pv: 0, load: 0, bat: 0, soc: 0, offline: 1},
  falha: {pv: 0, load: 2.6, bat: 0, soc: 50, fault: 1}
};
const b = S[scKey] || S.excedente;
const k = prop === 'solo' ? 10 : (prop === 'galpao' ? 14 : 1);
const hyb = sys === 'hibrido';
const off = !!b.offline;
const pv = b.pv * k, load = b.load * k, bat = hyb ? b.bat * k : 0;
const grid = b.gridOff ? 0 : pv - load - bat;
const on = (x) => (x ? 'inline' : 'none');
const fmt = (v) => (Math.round(Math.abs(v) * 10) / 10).toFixed(1).replace('.', ',') + ' kW';
const dur = (v) => Math.max(0.45, 2.3 - (Math.abs(v) / k) * 0.24).toFixed(2) + 's';
const night = tm === 'noite';
const rainy = w === 'chuva' || w === 'tempestade';
const clearish = w === 'sol' || w === 'parcial';

const DAY = {sky: 'linear-gradient(180deg,#4FA8F0 0%,#A9D8FF 62%,#E6F3FF 100%)', slabTop: '#DCE7CF', slabL: '#B9C7AC', slabR: '#A5B497', wallL: '#EEF2F8', wallR: '#FFFFFF', roof: '#2B3452', roofBack: '#3A4466', roofEdge: '#1B2238', panel: '#13297A', panelLine: '#3B5BD6', win: '#A8CFF5', frame: '#C9D0DE', door: '#0B1E6D', trunk: '#8A6A4F', leaf: '#86B86F', leafD: '#5E9150', path: '#F1F4FA', equip: '#F7F8FB', equipD: '#D6DCE8', pole: '#7A8296', wire: '#4A5268', wireOp: '0.8', lampHead: '#C9D0DE', shadowOp: '0.16', glare: '0.2'};
const NIGHT = {sky: 'linear-gradient(180deg,#040A22 0%,#0B1847 68%,#1A2A6C 100%)', slabTop: '#26354C', slabL: '#1A2638', slabR: '#152030', wallL: '#3D4A6E', wallR: '#4F5C82', roof: '#121729', roofBack: '#1A2036', roofEdge: '#0A0E1C', panel: '#0A1438', panelLine: '#25397F', win: '#FFC94D', frame: '#2A3554', door: '#0A1230', trunk: '#3F3530', leaf: '#33503F', leafD: '#243C30', path: '#3A4766', equip: '#7581A5', equipD: '#4E5A7E', pole: '#5A6380', wire: '#8A93B0', wireOp: '0.7', lampHead: '#FFE7A3', shadowOp: '0', glare: '0.07'};
let c;
if (night) {
  c = Object.assign({}, NIGHT, rainy || w === 'neblina' ? {sky: 'linear-gradient(180deg,#070D1E 0%,#172036 70%,#26304A 100%)', slabTop: '#2B394C'} : {});
} else if (w === 'tempestade') {
  c = Object.assign({}, DAY, {sky: 'linear-gradient(180deg,#242C3C 0%,#4A5468 60%,#6D778A 100%)', slabTop: '#7F8F7E', slabL: '#65735F', slabR: '#566351', wallL: '#A9B1BF', wallR: '#BCC3CF', roof: '#1E2438', roofBack: '#2A314A', panel: '#101C4A', panelLine: '#3B4F9A', win: '#FFD36B', leaf: '#4F7A47', leafD: '#3D6338', path: '#9AA3B8', equip: '#D3D8E2', equipD: '#A9B1C2', shadowOp: '0', glare: '0.14', lampHead: '#FFE7A3'});
} else if (w === 'chuva') {
  c = Object.assign({}, DAY, {sky: 'linear-gradient(180deg,#5A677C 0%,#8F9BAD 62%,#B5BFCC 100%)', slabTop: '#A3B39C', slabL: '#82927D', slabR: '#717F6C', wallL: '#CDD3DD', wallR: '#DCE1E8', roof: '#252C44', roofBack: '#323A57', panel: '#14235C', panelLine: '#5068C0', win: '#8FB3D9', leaf: '#679A5C', leafD: '#4A7744', path: '#C2CAD8', shadowOp: '0', glare: '0.24'});
} else if (w === 'neblina') {
  c = Object.assign({}, DAY, {sky: 'linear-gradient(180deg,#B9C1CC 0%,#D9DEE4 60%,#EEF0F3 100%)', slabTop: '#D0D8CB', slabL: '#B4BEAD', slabR: '#A3AE9C', wallL: '#E6E9EE', panel: '#2A3A75', panelLine: '#52639F', win: '#C7D6E6', shadowOp: '0', glare: '0'});
} else if (w === 'nublado') {
  c = Object.assign({}, DAY, {sky: 'linear-gradient(180deg,#8995A8 0%,#BBC4D0 62%,#DCE1E8 100%)', slabTop: '#CBD5C4', slabL: '#AAB5A2', slabR: '#98A390', wallL: '#E3E7EE', wallR: '#F2F4F7', panel: '#1A2A66', panelLine: '#3A4E9E', shadowOp: '0', glare: '0.05'});
} else if (tm === 'amanhecer') {
  c = Object.assign({}, DAY, {sky: 'linear-gradient(180deg,#2F4C92 0%,#9C86B4 40%,#FFB98A 76%,#FFE2B4 100%)', slabTop: '#D8D7BF', slabL: '#B3B19B', slabR: '#9F9D89', wallL: '#E0DAE6', wallR: '#FFE8D2', panelLine: '#6A7BE0', win: '#FFD38A', shadowOp: '0.2', glare: '0.5'});
} else if (tm === 'por') {
  c = Object.assign({}, DAY, {sky: 'linear-gradient(180deg,#2E2B74 0%,#A95A8E 38%,#FF8A5B 70%,#FFC983 100%)', slabTop: '#D9CCAF', slabL: '#B5A98F', slabR: '#A0957D', wallL: '#D9C4CF', wallR: '#FFD7B5', panelLine: '#7A6BE0', win: '#FFC94D', shadowOp: '0.22', glare: '0.55', lampHead: '#FFE7A3'});
} else if (w === 'parcial') {
  c = Object.assign({}, DAY, {sky: 'linear-gradient(180deg,#6AA6DA 0%,#B5D3EC 62%,#E4EEF7 100%)', shadowOp: '0.08', glare: '0.16'});
} else {
  c = Object.assign({}, DAY);
}
if (off) { Object.assign(c, {shadowOp: '0', glare: '0'}); }
const darkChip = night || w === 'tempestade';
Object.assign(c, darkChip
  ? {chip: 'rgba(9,20,70,0.9)', chipLine: 'rgba(255,255,255,0.16)', chipTxt: '#FFFFFF', chipSub: '#B9C4E8'}
  : {chip: 'rgba(255,255,255,0.95)', chipLine: '#C9D0DE', chipTxt: '#0B1E6D', chipSub: '#535A6B'});
const soc = b.soc;
for (let i = 0; i < 4; i++) { c['socOn' + i] = soc > i * 25 ? '#19B37A' : c.equipD; }
c.led = b.fault ? '#E5484D' : (off ? '#9AA3B8' : '#19B37A');
c.dotPv = '#FFC400'; c.dotLoad = '#4D8DFF'; c.dotBat = '#9B6BFF';
c.dotGrid = b.gridOff ? '#E5484D' : (grid > 0.05 ? '#19B37A' : (grid < -0.05 ? '#FF7A1A' : '#9AA3B8'));

const label = prop === 'solo' ? 'Sítio' : (prop === 'galpao' ? 'Empresa' : 'Casa');
const t = {
  pvL: b.limited ? 'Solar · limitado' : (pv < 0.05 && night ? 'Solar · noite' : 'Solar'), pvV: fmt(pv),
  loadL: label, loadV: fmt(load),
  gridL: b.gridOff ? 'Rede caiu' : (grid > 0.05 ? 'Vai p/ rede' : (grid < -0.05 ? 'Vem da rede' : 'Rede')),
  gridV: b.gridOff ? 'sem energia' : fmt(grid),
  batL: 'Bateria ' + soc + '%',
  batV: (bat > 0.05 ? '+' : (bat < -0.05 ? '−' : '')) + fmt(bat)
};
const d = {
  casa: on(prop === 'casa'), solo: on(prop === 'solo'), galpao: on(prop === 'galpao'),
  pv: on(pv > 0.05 && !off), load: on(meter && load > 0.05 && !off),
  exp: on(meter && grid > 0.05 && !off), imp: on(meter && grid < -0.05 && !off),
  batC: on(bat > 0.05 && !off), batD: on(bat < -0.05 && !off),
  bat: on(hyb), inv: on(sys !== 'micro'), gw: on(sys === 'micro'),
  weak: on(sys === 'micro' && p.weak === 'sim'),
  gridOff: on(!!b.gridOff), fault: on(!!b.fault), wet: on(rainy),
  lamp: on(night || tm === 'por' || w === 'tempestade'),
  chip_pv: on(showChips && !off), chip_load: on(showChips && meter && !off), chip_grid: on(showChips && meter && !off), chip_bat: on(showChips && hyb && !off),
  sun: on(!night && clearish), moon: on(night && w !== 'chuva' && w !== 'tempestade' && w !== 'neblina'),
  stars: on(night && clearish), rain: on(rainy), flash: on(w === 'tempestade'), fog: on(w === 'neblina'),
  offline: on(off)
};
const a = {pv: dur(pv), load: dur(load), exp: dur(grid), imp: dur(grid), batC: dur(bat), batD: dur(bat)};
const sunPos = tm === 'amanhecer' ? {x: '4%', y: '22%', core: '#FFD08A'} : (tm === 'por' ? {x: '76%', y: '20%', core: '#FFC27A'} : {x: '72%', y: '3%', core: '#FFF6CC'});
const CL = {
  parcial: [['4%', '9%', '40%'], ['54%', '21%', '30%']],
  nublado: [['-8%', '3%', '50%'], ['30%', '-2%', '54%'], ['66%', '8%', '44%'], ['8%', '20%', '40%']],
  chuva: [['-8%', '1%', '52%'], ['28%', '-3%', '56%'], ['64%', '5%', '46%'], ['6%', '17%', '42%'], ['52%', '20%', '40%']],
  tempestade: [['-8%', '1%', '52%'], ['28%', '-3%', '56%'], ['64%', '5%', '46%'], ['6%', '17%', '42%'], ['52%', '20%', '40%']]
};
let cloudCol = '#FFFFFF';
if (w === 'nublado') cloudCol = '#F1F3F7';
if (w === 'chuva') cloudCol = '#7E899B';
if (w === 'tempestade') cloudCol = '#3E475A';
if (night) cloudCol = w === 'parcial' ? '#2B3657' : '#262F45';
if (!night && w === 'parcial' && (tm === 'amanhecer' || tm === 'por')) cloudCol = '#FFE1CC';
const list = CL[w] || [];
const cl = [];
for (let i = 0; i < 5; i++) {
  const it = list[i];
  cl.push(it ? {x: it[0], y: it[1], w: it[2], show: 'block'} : {x: '0%', y: '0%', w: '10%', show: 'none'});
}
const wName = {sol: 'ensolarado', parcial: 'parcialmente nublado', nublado: 'nublado', chuva: 'chuva', tempestade: 'tempestade', neblina: 'neblina'}[w] || '';
return {
  c, d, t, a, cl0: cl[0], cl1: cl[1], cl2: cl[2], cl3: cl[3], cl4: cl[4], sunPos, cloudCol,
  fade: p.fade || 'rgba(255,255,255,0)',
  radius: p.radius || '0px',
  aria: label + ': solar ' + fmt(pv) + ', consumo ' + fmt(load) + ', ' + wName
};
}
}
