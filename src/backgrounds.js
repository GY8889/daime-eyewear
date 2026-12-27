const legacyBackground = '#e8ecdf';
const hexColor = /^#[\da-f]{6}$/i;

export const backgroundPresets = [
  {id:'warm-pearl',label:'暖珍珠',color:'#f1ece1'},
  {id:'cool-mist',label:'冷雾蓝',color:'#e0ebee'},
  {id:'sand',label:'浅沙色',color:'#ecdfd0'},
  {id:'slate',label:'岩灰绿',color:'#5b706f'},
  {id:'graphite',label:'深石墨',color:'#343f4b'},
  {id:'transparent',label:'透明',color:'transparent'},
];
const presets = Object.fromEntries(backgroundPresets.map(preset=>[preset.id,preset]));

export function recommendedBackground(project, modelColors = []) {
  const colors = hexColor.test(project.appearance?.frame) ? [project.appearance.frame] : modelColors;
  const samples = colors.filter(color=>hexColor.test(color)).map(color=>{
    const [r,g,b] = [1,3,5].map(offset=>parseInt(color.slice(offset,offset+2),16));
    return {light:r*.2126+g*.7152+b*.0722, warm:r-b>22, cool:b-r>22};
  });
  if (samples.length) {
    if (samples.some(sample=>sample.light>=173)) {
      const mixed = samples.some(sample=>sample.light<=106 || sample.warm);
      return presets[mixed?'slate':'graphite'];
    }
    if (project.appearance?.frameOpacity<.7) return presets.slate;
    if (samples.some(sample=>sample.warm)) return presets['cool-mist'];
    if (samples.some(sample=>sample.cool)) return presets.sand;
    return presets['warm-pearl'];
  }
  if (/银|白|透明/.test(project.color || '')) return presets.graphite;
  if (/金属|金色/.test(`${project.category || ''} ${project.color || ''}`)) return presets.slate;
  return presets['warm-pearl'];
}

export function backgroundSelection(project) {
  if (project.backgroundPreset === 'auto') return 'auto';
  if (presets[project.backgroundPreset]) return project.backgroundPreset;
  if (project.background === 'transparent') return 'transparent';
  if (hexColor.test(project.background) && (project.backgroundPreset==='custom' || project.background!==legacyBackground)) return 'custom';
  return 'auto';
}

export function backgroundValue(project, recommendation) {
  const selection = backgroundSelection(project);
  if (selection==='auto') return recommendation.color;
  if (selection==='custom') return project.background;
  return presets[selection].color;
}
