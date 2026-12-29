export function inferredPhotoView(name) {
  const stem = name.replace(/\.[^.]+$/, '').normalize('NFKC');
  if (/图纸|工程图|\bcad\b/i.test(stem)) return 'cad';
  if (/网格参考|底盘参考|校准板/i.test(stem)) return 'grid';
  if (/局部|细节|特写|detail|close[ -_]?up/i.test(stem)) return 'detail';
  if (/折叠|folded/i.test(stem)) return 'folded';
  if (/45[°度]|(?:^|[^a-z\d])45(?:deg)?(?:$|[^a-z\d])|斜视|斜侧|斜面|perspective|angle|oblique/i.test(stem)) return 'angle';
  if (/俯视|俯拍|顶视|overhead|(?:^|[-_ ])top(?:$|[-_ 0-9])/i.test(stem)) return 'top';
  if (/左侧|左面|^left$|left[-_ ]?side/i.test(stem)) return 'left';
  if (/右侧|右面|^right$|right[-_ ]?side/i.test(stem)) return 'right';
  if (/背面|后视|后面|背视|front[-_ ]?back|(?:^|[-_ ])(?:back|rear)(?:$|[-_ 0-9])/i.test(stem)) return 'back';
  if (/正面|正视|前视|front/i.test(stem)) return 'front';
  if (/侧面|侧视|side|profile/i.test(stem)) return 'side';
  return 'unassigned';
}

export function photoViewForAnalysis(photo) {
  // Previous uploads could get a 45° tag from digits inside a camera number or chat filename.
  if (photo.view==='angle' && !photo.viewConfirmed && /45/.test(photo.name.normalize('NFKC'))) {
    return inferredPhotoView(photo.name);
  }
  return photo.view || 'unassigned';
}
